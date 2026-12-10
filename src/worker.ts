import { DurableObject } from 'cloudflare:workers';
import LudoEngine from '../public/ludo-engine.js';
import type { GameState, QuizOption } from './types';

interface SeatState {
    playerIndex: number;
    name: string;
    token: string;
    connected: boolean;
    isBot: boolean;
    tempBot: boolean;
}

type PendingAction =
    | { type: 'NO_MOVE_DELAY'; outcome: 'THREE_SIXES' | 'NO_MOVES' }
    | { type: 'POST_MOVE' }
    | { type: 'FINALIZE_TURN'; playerFinished: boolean }
    | { type: 'POST_QUIZ'; playerFinished: boolean; gameOver: boolean }
    | { type: 'BOT_STEP' }
    | { type: 'DISCONNECT_BOT'; targetPlayerIndex: number };

interface RoomData {
    roomId: string;
    mode: 'normal' | 'quiz';
    maxPlayers: number;
    phase: 'LOBBY' | 'PLAYING' | 'FINISHED';
    hostToken: string;
    seats: SeatState[];
    game: GameState | null;
    privateQuiz: QuizOption | null;
    pendingAction: PendingAction | null;
}

interface WsAttachment {
    playerToken: string;
    playerIndex: number;
}

function sanitizeName(raw: unknown, fallback: string): string {
    if (typeof raw !== 'string') return fallback;
    const clean = raw.trim().replace(/[<>]/g, '').slice(0, 18);
    return clean || fallback;
}

function sanitizeRoomCode(raw: unknown): string {
    if (typeof raw !== 'string') return '';
    return raw.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 16);
}

function generateRoomCode(): string {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const bytes = new Uint8Array(6);
    crypto.getRandomValues(bytes);
    let code = '';
    for (let i = 0; i < 6; i++) {
        code += chars[bytes[i] % chars.length];
    }
    return code;
}

function corsHeaders(): Record<string, string> {
    return {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type'
    };
}

export class LudoRoom extends DurableObject<Env> {
    constructor(ctx: DurableObjectState, env: Env) {
        super(ctx, env);
        ctx.blockConcurrencyWhile(async () => {
            this.ctx.storage.sql.exec(`
                CREATE TABLE IF NOT EXISTS room_store (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    data TEXT NOT NULL
                )
            `);
        });
    }

    private loadRoom(): RoomData | null {
        const rows = this.ctx.storage.sql.exec<{ data: string }>('SELECT data FROM room_store WHERE id = 1').toArray();
        if (rows.length === 0) return null;
        try {
            return JSON.parse(rows[0].data) as RoomData;
        } catch {
            return null;
        }
    }

    private saveRoom(room: RoomData): void {
        this.ctx.storage.sql.exec(
            'INSERT OR REPLACE INTO room_store (id, data) VALUES (1, ?)',
            JSON.stringify(room)
        );
    }

    private async scheduleAction(room: RoomData, action: PendingAction, delayMs: number): Promise<void> {
        room.pendingAction = action;
        this.saveRoom(room);
        await this.ctx.storage.setAlarm(Date.now() + delayMs);
    }

    private async clearScheduledAction(room: RoomData): Promise<void> {
        room.pendingAction = null;
        this.saveRoom(room);
        await this.ctx.storage.deleteAlarm();
    }

    private serializeForClient(room: RoomData) {
        return {
            roomId: room.roomId,
            mode: room.mode,
            maxPlayers: room.maxPlayers,
            phase: room.phase,
            hostToken: room.hostToken,
            seats: room.seats.map((s) => ({
                playerIndex: s.playerIndex,
                name: s.name,
                connected: s.connected,
                isBot: s.isBot,
                isHost: s.token === room.hostToken
            })),
            game: room.game
        };
    }

    private broadcast(payload: unknown): void {
        const raw = JSON.stringify(payload);
        for (const ws of this.ctx.getWebSockets()) {
            try {
                ws.send(raw);
            } catch {
                // Socket sudah tertutup
            }
        }
    }

    private broadcastRoomState(room: RoomData): void {
        this.broadcast({ type: 'room_state', room: this.serializeForClient(room) });
    }

    private getNextFreePlayerIndex(room: RoomData): number {
        const used = new Set(room.seats.map((s) => s.playerIndex));
        for (let i = 0; i < room.maxPlayers; i++) {
            if (!used.has(i)) return i;
        }
        return -1;
    }

    private async scheduleBotIfNeeded(room: RoomData): Promise<void> {
        if (room.phase !== 'PLAYING' || !room.game || room.game.isGameOver) return;
        const currentSeat = room.seats.find((s) => s.playerIndex === room.game!.currentTurn);
        if (!currentSeat || (!currentSeat.isBot && !currentSeat.tempBot)) return;
        if (currentSeat.tempBot && currentSeat.connected) {
            currentSeat.tempBot = false;
            this.saveRoom(room);
            return;
        }

        const delay = room.game.state === 'QUIZ' ? 1100 : 650;
        await this.scheduleAction(room, { type: 'BOT_STEP' }, delay);
    }

    private async startMoveSequence(room: RoomData, pawnIndex: number): Promise<boolean> {
        if (!room.game) return false;
        const moveRes = LudoEngine.applyPawnMove(room.game, pawnIndex);
        if (!moveRes.ok || !moveRes.pawn) return false;

        const stepDelay = moveRes.pawn.dist === 0 ? 450 : Math.min(1100, 260 + room.game.diceVal * 130);
        await this.scheduleAction(room, { type: 'POST_MOVE' }, stepDelay);
        this.broadcastRoomState(room);
        return true;
    }

    private async startQuizSubmission(
        room: RoomData,
        submission: { selectedIndex?: number; selectedPairs?: string[] }
    ): Promise<boolean> {
        if (!room.game || !room.privateQuiz || room.game.state !== 'QUIZ') return false;
        const activeTurn = room.game.currentTurn;
        const isCorrect = LudoEngine.gradeQuizSubmission(room.privateQuiz, submission);
        room.privateQuiz = null;

        const res = LudoEngine.applyQuizResult(room.game as never, isCorrect);
        if (!res.ok) return false;

        const playerFinished = 'playerFinished' in res ? Boolean(res.playerFinished) : false;
        const gameOver = 'gameOver' in res ? Boolean(res.gameOver) : false;

        await this.scheduleAction(
            room,
            {
                type: 'POST_QUIZ',
                playerFinished,
                gameOver
            },
            1100
        );
        this.broadcast({ type: 'quiz_feedback', playerIndex: activeTurn, isCorrect });
        this.broadcastRoomState(room);
        return true;
    }

    // RPC dipanggil Worker saat membuat room baru
    async initRoom(params: {
        roomId: string;
        mode: 'normal' | 'quiz';
        maxPlayers: number;
        hostToken: string;
        hostName: string;
    }): Promise<{ ok: boolean; alreadyExists?: boolean; roomId?: string }> {
        const existing = this.loadRoom();
        if (existing) {
            return { ok: false, alreadyExists: true };
        }

        const maxPlayers = Math.min(5, Math.max(2, params.maxPlayers || 5));
        const room: RoomData = {
            roomId: params.roomId,
            mode: params.mode === 'normal' ? 'normal' : 'quiz',
            maxPlayers,
            phase: 'LOBBY',
            hostToken: params.hostToken,
            seats: [
                {
                    playerIndex: 0,
                    name: sanitizeName(params.hostName, 'Pemain 1'),
                    token: params.hostToken,
                    connected: false,
                    isBot: false,
                    tempBot: false
                }
            ],
            game: null,
            privateQuiz: null,
            pendingAction: null
        };

        this.saveRoom(room);
        console.log(JSON.stringify({ message: 'room_created', roomId: room.roomId, mode: room.mode, maxPlayers }));
        return { ok: true, roomId: room.roomId };
    }

    async fetch(request: Request): Promise<Response> {
        if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
            return new Response('Expected WebSocket upgrade', { status: 426 });
        }

        const url = new URL(request.url);
        const token = (url.searchParams.get('token') || '').trim();
        const reqName = sanitizeName(url.searchParams.get('name'), '');

        const pair = new WebSocketPair();
        const [client, server] = Object.values(pair);

        const room = this.loadRoom();
        if (!room) {
            this.ctx.acceptWebSocket(server);
            server.send(JSON.stringify({ type: 'room_error', message: 'Room tidak ditemukan.' }));
            server.close(1008, 'Room not found');
            return new Response(null, { status: 101, webSocket: client });
        }

        if (!token || token.length < 6) {
            this.ctx.acceptWebSocket(server);
            server.send(JSON.stringify({ type: 'room_error', message: 'Token pemain tidak valid.' }));
            server.close(1008, 'Invalid token');
            return new Response(null, { status: 101, webSocket: client });
        }

        let seat = room.seats.find((s) => s.token === token && !s.isBot);
        if (seat) {
            seat.connected = true;
            seat.tempBot = false;
            if (reqName) seat.name = reqName;
            if (room.pendingAction?.type === 'DISCONNECT_BOT' && room.pendingAction.targetPlayerIndex === seat.playerIndex) {
                await this.clearScheduledAction(room);
            }
        } else {
            if (room.phase !== 'LOBBY') {
                this.ctx.acceptWebSocket(server);
                server.send(JSON.stringify({ type: 'room_error', message: 'Permainan di room ini sudah dimulai.' }));
                server.close(1008, 'Game already started');
                return new Response(null, { status: 101, webSocket: client });
            }

            const freeIndex = this.getNextFreePlayerIndex(room);
            if (freeIndex === -1) {
                this.ctx.acceptWebSocket(server);
                server.send(JSON.stringify({ type: 'room_error', message: `Room ${room.roomId} sudah penuh (${room.maxPlayers} pemain).` }));
                server.close(1008, 'Room full');
                return new Response(null, { status: 101, webSocket: client });
            }

            seat = {
                playerIndex: freeIndex,
                name: reqName || `Pemain ${freeIndex + 1}`,
                token,
                connected: true,
                isBot: false,
                tempBot: false
            };
            room.seats.push(seat);
            room.seats.sort((a, b) => a.playerIndex - b.playerIndex);
        }

        this.ctx.acceptWebSocket(server);
        server.serializeAttachment({ playerToken: token, playerIndex: seat.playerIndex } satisfies WsAttachment);

        this.saveRoom(room);
        server.send(
            JSON.stringify({
                type: 'joined_room',
                roomId: room.roomId,
                playerIndex: seat.playerIndex,
                playerToken: token
            })
        );
        this.broadcastRoomState(room);

        return new Response(null, { status: 101, webSocket: client });
    }

    async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
        if (typeof message !== 'string') return;
        let payload: Record<string, unknown>;
        try {
            payload = JSON.parse(message) as Record<string, unknown>;
        } catch {
            return;
        }

        if (payload.type === 'ping') {
            ws.send(JSON.stringify({ type: 'pong' }));
            return;
        }

        const att = ws.deserializeAttachment() as WsAttachment | null;
        if (!att) return;

        const room = this.loadRoom();
        if (!room) return;
        const seat = room.seats.find((s) => s.token === att.playerToken && !s.isBot);
        if (!seat) return;

        switch (payload.type) {
            case 'update_room_settings': {
                if (room.phase !== 'LOBBY' || seat.token !== room.hostToken) return;
                if (payload.mode === 'normal' || payload.mode === 'quiz') {
                    room.mode = payload.mode;
                }
                if (payload.maxPlayers !== undefined) {
                    const minAllowed = Math.max(2, room.seats.reduce((m, s) => Math.max(m, s.playerIndex + 1), 0));
                    const nextMax = Number(payload.maxPlayers);
                    if (Number.isInteger(nextMax) && nextMax >= minAllowed && nextMax <= 5) {
                        room.maxPlayers = nextMax;
                    }
                }
                this.saveRoom(room);
                this.broadcastRoomState(room);
                break;
            }

            case 'start_game': {
                if (room.phase !== 'LOBBY' || seat.token !== room.hostToken) {
                    ws.send(JSON.stringify({ type: 'room_error', message: 'Hanya Host yang dapat memulai permainan.' }));
                    return;
                }
                if (Boolean(payload.fillWithBots)) {
                    for (let i = 0; i < room.maxPlayers; i++) {
                        if (!room.seats.some((s) => s.playerIndex === i)) {
                            room.seats.push({
                                playerIndex: i,
                                name: `Bot ${LudoEngine.PLAYERS[i].name}`,
                                token: `bot-${i}`,
                                connected: true,
                                isBot: true,
                                tempBot: false
                            });
                        }
                    }
                    room.seats.sort((a, b) => a.playerIndex - b.playerIndex);
                }
                if (room.seats.length < 2) {
                    ws.send(JSON.stringify({
                        type: 'room_error',
                        message: 'Minimal 2 pemain untuk memulai (atau aktifkan isi slot kosong dengan Bot).'
                    }));
                    return;
                }

                await this.clearScheduledAction(room);
                const activePlayers = room.seats.map((s) => s.playerIndex);
                room.game = LudoEngine.createInitialGameState({ mode: room.mode, activePlayers });
                room.privateQuiz = null;
                room.phase = 'PLAYING';
                this.saveRoom(room);
                this.broadcastRoomState(room);
                await this.scheduleBotIfNeeded(room);
                break;
            }

            case 'restart_game': {
                if (seat.token !== room.hostToken) {
                    ws.send(JSON.stringify({ type: 'room_error', message: 'Hanya Host yang dapat mengulang permainan.' }));
                    return;
                }
                await this.clearScheduledAction(room);
                const activePlayers = room.seats.map((s) => s.playerIndex);
                room.game = LudoEngine.createInitialGameState({ mode: room.mode, activePlayers });
                room.privateQuiz = null;
                room.phase = 'PLAYING';
                this.saveRoom(room);
                this.broadcastRoomState(room);
                await this.scheduleBotIfNeeded(room);
                break;
            }

            case 'roll_dice': {
                if (room.phase !== 'PLAYING' || !room.game || room.game.isGameOver) return;
                if (seat.playerIndex !== room.game.currentTurn) return;

                const res = LudoEngine.applyRollDice(room.game);
                if (!res.ok) return;

                if (res.outcome === 'THREE_SIXES' || res.outcome === 'NO_MOVES') {
                    await this.scheduleAction(room, { type: 'NO_MOVE_DELAY', outcome: res.outcome }, 950);
                } else {
                    this.saveRoom(room);
                }
                this.broadcastRoomState(room);
                break;
            }

            case 'move_pawn': {
                if (room.phase !== 'PLAYING' || !room.game || room.game.isGameOver) return;
                if (seat.playerIndex !== room.game.currentTurn) return;
                if (typeof payload.pawnIndex !== 'number' || !Number.isInteger(payload.pawnIndex)) return;

                await this.startMoveSequence(room, payload.pawnIndex);
                break;
            }

            case 'submit_quiz': {
                if (room.phase !== 'PLAYING' || !room.game || room.game.isGameOver) return;
                if (seat.playerIndex !== room.game.currentTurn) return;

                await this.startQuizSubmission(room, {
                    selectedIndex: typeof payload.selectedIndex === 'number' ? payload.selectedIndex : undefined,
                    selectedPairs: Array.isArray(payload.selectedPairs) ? (payload.selectedPairs as string[]) : undefined
                });
                break;
            }

            case 'leave_room': {
                await this.removeOrBotSeat(room, seat.token, true);
                try {
                    ws.close(1000, 'Left room');
                } catch {
                    // abaikan
                }
                break;
            }
        }
    }

    async webSocketClose(ws: WebSocket): Promise<void> {
        await this.handleSocketDisconnect(ws);
    }

    async webSocketError(ws: WebSocket): Promise<void> {
        await this.handleSocketDisconnect(ws);
    }

    private async handleSocketDisconnect(ws: WebSocket): Promise<void> {
        const att = ws.deserializeAttachment() as WsAttachment | null;
        if (!att) return;

        // Cek apakah pemain masih punya tab WebSocket aktif lain untuk token yang sama
        const stillOpen = this.ctx.getWebSockets().some((other) => {
            if (other === ws) return false;
            const otherAtt = other.deserializeAttachment() as WsAttachment | null;
            return otherAtt?.playerToken === att.playerToken;
        });
        if (stillOpen) return;

        const room = this.loadRoom();
        if (!room) return;
        await this.removeOrBotSeat(room, att.playerToken, false);
    }

    private async removeOrBotSeat(room: RoomData, token: string, explicitLeave: boolean): Promise<void> {
        const idx = room.seats.findIndex((s) => s.token === token && !s.isBot);
        if (idx === -1) return;
        const seat = room.seats[idx];

        if (room.phase === 'LOBBY' || explicitLeave) {
            room.seats.splice(idx, 1);
            if (room.seats.every((s) => s.isBot)) {
                await this.ctx.storage.deleteAlarm();
                this.ctx.storage.sql.exec('DELETE FROM room_store');
                return;
            }
            if (seat.token === room.hostToken) {
                const nextHuman = room.seats.find((s) => !s.isBot);
                if (nextHuman) room.hostToken = nextHuman.token;
            }
            if (room.phase === 'PLAYING' && room.game && !room.game.isGameOver) {
                seat.isBot = true;
                seat.connected = true;
                seat.tempBot = false;
                seat.name = `${seat.name} (Bot)`;
                room.seats.push(seat);
                room.seats.sort((a, b) => a.playerIndex - b.playerIndex);
                this.saveRoom(room);
                this.broadcastRoomState(room);
                await this.scheduleBotIfNeeded(room);
                return;
            }
            this.saveRoom(room);
            this.broadcastRoomState(room);
            return;
        }

        seat.connected = false;
        this.saveRoom(room);
        this.broadcastRoomState(room);

        if (
            room.phase === 'PLAYING' &&
            room.game &&
            !room.game.isGameOver &&
            room.game.currentTurn === seat.playerIndex &&
            !room.pendingAction
        ) {
            await this.scheduleAction(room, { type: 'DISCONNECT_BOT', targetPlayerIndex: seat.playerIndex }, 15000);
        }
    }

    async alarm(): Promise<void> {
        const room = this.loadRoom();
        if (!room || !room.pendingAction) return;

        const action = room.pendingAction;
        room.pendingAction = null;

        if (action.type === 'NO_MOVE_DELAY') {
            if (room.phase === 'PLAYING' && room.game && !room.game.isGameOver) {
                LudoEngine.finishNoMoveDelay(room.game, action.outcome);
                this.saveRoom(room);
                this.broadcastRoomState(room);
                await this.scheduleBotIfNeeded(room);
            }
            return;
        }

        if (action.type === 'POST_MOVE') {
            if (room.phase !== 'PLAYING' || !room.game || room.game.isGameOver) return;
            const post = LudoEngine.resolvePostMove(room.game as never);
            const playerFinished = 'playerFinished' in post ? Boolean(post.playerFinished) : false;
            const quizType = 'quizType' in post ? post.quizType : null;
            const captured = 'captured' in post ? Boolean(post.captured) : false;

            if (post.gameOver) {
                room.phase = 'FINISHED';
                this.saveRoom(room);
                this.broadcastRoomState(room);
                this.broadcast({ type: 'game_over', rankings: room.game.rankings });
                return;
            }

            if (quizType) {
                const fullQuiz = LudoEngine.pickRandomQuiz(quizType) as QuizOption;
                room.privateQuiz = fullQuiz;
                room.game.state = 'QUIZ';
                room.game.currentQuiz = LudoEngine.sanitizeQuiz(fullQuiz) as QuizOption | null;
                room.game.currentQuizType = quizType as GameState['currentQuizType'];
                this.saveRoom(room);
                this.broadcastRoomState(room);
                await this.scheduleBotIfNeeded(room);
                return;
            }

            if (captured) {
                await this.scheduleAction(room, { type: 'FINALIZE_TURN', playerFinished }, 700);
                this.broadcastRoomState(room);
                return;
            }

            LudoEngine.finalizeTurnAfterAction(room.game as never, playerFinished);
            this.saveRoom(room);
            this.broadcastRoomState(room);
            await this.scheduleBotIfNeeded(room);
            return;
        }

        if (action.type === 'FINALIZE_TURN') {
            if (room.phase !== 'PLAYING' || !room.game || room.game.isGameOver) return;
            LudoEngine.finalizeTurnAfterAction(room.game, action.playerFinished);
            this.saveRoom(room);
            this.broadcastRoomState(room);
            await this.scheduleBotIfNeeded(room);
            return;
        }

        if (action.type === 'POST_QUIZ') {
            if (room.phase !== 'PLAYING' || !room.game) return;
            if (action.gameOver) {
                room.phase = 'FINISHED';
                this.saveRoom(room);
                this.broadcastRoomState(room);
                this.broadcast({ type: 'game_over', rankings: room.game.rankings });
                return;
            }
            LudoEngine.finalizeTurnAfterAction(room.game, action.playerFinished);
            this.saveRoom(room);
            this.broadcastRoomState(room);
            await this.scheduleBotIfNeeded(room);
            return;
        }

        if (action.type === 'DISCONNECT_BOT') {
            const seat = room.seats.find((s) => s.playerIndex === action.targetPlayerIndex);
            if (
                seat &&
                !seat.connected &&
                room.phase === 'PLAYING' &&
                room.game &&
                !room.game.isGameOver &&
                room.game.currentTurn === seat.playerIndex
            ) {
                seat.tempBot = true;
                this.saveRoom(room);
                await this.scheduleBotIfNeeded(room);
            }
            return;
        }

        if (action.type === 'BOT_STEP') {
            if (room.phase !== 'PLAYING' || !room.game || room.game.isGameOver) return;
            const seat = room.seats.find((s) => s.playerIndex === room.game!.currentTurn);
            if (!seat || (!seat.isBot && !seat.tempBot)) return;

            if (room.game.state === 'ROLL') {
                const res = LudoEngine.applyRollDice(room.game);
                if (!res.ok) return;
                if (res.outcome === 'THREE_SIXES' || res.outcome === 'NO_MOVES') {
                    await this.scheduleAction(room, { type: 'NO_MOVE_DELAY', outcome: res.outcome }, 900);
                } else {
                    await this.scheduleAction(room, { type: 'BOT_STEP' }, 650);
                }
                this.broadcastRoomState(room);
            } else if (room.game.state === 'WAIT_MOVE') {
                const pawnId = LudoEngine.chooseBotMove(room.game);
                if (pawnId !== null && pawnId !== undefined) {
                    await this.startMoveSequence(room, pawnId);
                }
            } else if (room.game.state === 'QUIZ' && room.privateQuiz) {
                const sub = LudoEngine.chooseBotQuizSubmission(room.privateQuiz);
                await this.startQuizSubmission(room, sub);
            }
        }
    }
}

export default {
    async fetch(request: Request, env: Env): Promise<Response> {
        const url = new URL(request.url);

        if (request.method === 'OPTIONS') {
            return new Response(null, { headers: corsHeaders() });
        }

        if (url.pathname === '/api/health' || url.pathname === '/health') {
            return Response.json(
                { status: 'ok', runtime: 'cloudflare-workers' },
                { headers: corsHeaders() }
            );
        }

        if (url.pathname === '/api/rooms' && request.method === 'POST') {
            try {
                const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
                const hostToken = typeof body.playerToken === 'string' && body.playerToken.length >= 6
                    ? body.playerToken
                    : crypto.randomUUID();
                const hostName = sanitizeName(body.playerName, 'Pemain 1');
                const mode = body.mode === 'normal' ? 'normal' : 'quiz';
                const maxPlayers = Math.min(5, Math.max(2, Number(body.maxPlayers) || 5));

                for (let attempt = 0; attempt < 5; attempt++) {
                    const roomId = generateRoomCode();
                    const stub = env.LUDO_ROOM.getByName(roomId);
                    const res = await stub.initRoom({ roomId, mode, maxPlayers, hostToken, hostName });
                    if (res.ok) {
                        return Response.json({ roomId, playerToken: hostToken }, { headers: corsHeaders() });
                    }
                }
                return Response.json(
                    { error: 'Gagal membuat kode room unik, coba lagi.' },
                    { status: 503, headers: corsHeaders() }
                );
            } catch (err) {
                console.error(JSON.stringify({ message: 'create_room_failed', error: err instanceof Error ? err.message : String(err) }));
                return Response.json(
                    { error: 'Permintaan pembuatan room tidak valid.' },
                    { status: 400, headers: corsHeaders() }
                );
            }
        }

        if (url.pathname === '/ws') {
            const roomId = sanitizeRoomCode(url.searchParams.get('room'));
            if (!roomId) {
                return new Response('Missing room parameter', { status: 400 });
            }
            const stub = env.LUDO_ROOM.getByName(roomId);
            return stub.fetch(request);
        }

        return env.ASSETS.fetch(request);
    }
} satisfies ExportedHandler<Env>;
