const path = require('path');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const LudoEngine = require('./public/ludo-engine');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
    cors: {
        origin: '*',
        methods: ['GET', 'POST']
    },
    pingInterval: 25000,
    pingTimeout: 20000
});

const PUBLIC_DIR = path.join(__dirname, 'public');
app.use(express.static(PUBLIC_DIR));

app.get('/health', (_req, res) => {
    res.json({
        status: 'ok',
        rooms: Object.keys(rooms).length,
        uptime: Math.floor(process.uptime())
    });
});

// Fallback ke index.html untuk route non-file (misal /?room=XYZ)
app.get('/', (_req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

const rooms = {};
const ROOM_TTL_MS = 10 * 60 * 1000;

function generateRoomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    do {
        code = '';
        for (let i = 0; i < 6; i++) {
            code += chars[Math.floor(Math.random() * chars.length)];
        }
    } while (rooms[code]);
    return code;
}

function sanitizeName(raw, fallback) {
    if (typeof raw !== 'string') return fallback;
    const clean = raw.trim().replace(/[<>]/g, '').slice(0, 18);
    return clean || fallback;
}

function sanitizeRoomCode(raw) {
    if (typeof raw !== 'string') return '';
    return raw.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 16);
}

function clearRoomTimers(room) {
    if (!room || !Array.isArray(room.timers)) return;
    room.timers.forEach(t => clearTimeout(t));
    room.timers = [];
}

function scheduleRoomTimer(room, fn, delayMs) {
    const id = setTimeout(() => {
        room.timers = room.timers.filter(t => t !== id);
        if (!rooms[room.roomId]) return;
        fn();
    }, delayMs);
    room.timers.push(id);
    return id;
}

function serializeRoomForClient(room) {
    return {
        roomId: room.roomId,
        mode: room.mode,
        maxPlayers: room.maxPlayers,
        phase: room.phase,
        hostToken: room.hostToken,
        seats: room.seats.map(s => ({
            playerIndex: s.playerIndex,
            name: s.name,
            connected: s.connected,
            isBot: s.isBot,
            isHost: s.token === room.hostToken
        })),
        game: room.game
    };
}

function emitRoomState(room) {
    room.lastActivity = Date.now();
    io.to(room.roomId).emit('room_state', serializeRoomForClient(room));
}

function findSeatBySocket(room, socketId) {
    return room.seats.find(s => s.socketId === socketId);
}

function getNextFreePlayerIndex(room) {
    const used = new Set(room.seats.map(s => s.playerIndex));
    for (let i = 0; i < room.maxPlayers; i++) {
        if (!used.has(i)) return i;
    }
    return -1;
}

function scheduleBotIfNeeded(room) {
    if (!room || room.phase !== 'PLAYING' || !room.game || room.game.isGameOver) return;
    const currentSeat = room.seats.find(s => s.playerIndex === room.game.currentTurn);
    if (!currentSeat || (!currentSeat.isBot && !currentSeat.tempBot)) return;
    if (currentSeat.tempBot && currentSeat.connected) {
        currentSeat.tempBot = false;
        return;
    }

    if (room.game.state === 'ROLL') {
        scheduleRoomTimer(room, () => {
            if (room.phase !== 'PLAYING' || room.game.state !== 'ROLL') return;
            const res = LudoEngine.applyRollDice(room.game);
            if (!res.ok) return;
            emitRoomState(room);

            if (res.outcome === 'THREE_SIXES' || res.outcome === 'NO_MOVES') {
                scheduleRoomTimer(room, () => {
                    LudoEngine.finishNoMoveDelay(room.game, res.outcome);
                    emitRoomState(room);
                    scheduleBotIfNeeded(room);
                }, 900);
            } else {
                scheduleBotIfNeeded(room);
            }
        }, 700);
    } else if (room.game.state === 'WAIT_MOVE') {
        scheduleRoomTimer(room, () => {
            if (room.phase !== 'PLAYING' || room.game.state !== 'WAIT_MOVE') return;
            const pawnId = LudoEngine.chooseBotMove(room.game);
            if (pawnId === null || pawnId === undefined) return;
            executeMoveSequence(room, pawnId);
        }, 700);
    } else if (room.game.state === 'QUIZ' && room.privateQuiz) {
        scheduleRoomTimer(room, () => {
            if (room.phase !== 'PLAYING' || room.game.state !== 'QUIZ') return;
            const sub = LudoEngine.chooseBotQuizSubmission(room.privateQuiz);
            executeQuizSubmission(room, sub);
        }, 1200);
    }
}

function executeMoveSequence(room, pawnIndex) {
    const moveRes = LudoEngine.applyPawnMove(room.game, pawnIndex);
    if (!moveRes.ok) return false;
    emitRoomState(room);

    const stepDelay = moveRes.pawn.dist === 0 ? 450 : Math.min(1100, 260 + room.game.diceVal * 130);
    scheduleRoomTimer(room, () => {
        if (room.phase !== 'PLAYING' || room.game.isGameOver) return;
        const post = LudoEngine.resolvePostMove(room.game);

        if (post.gameOver) {
            room.phase = 'FINISHED';
            emitRoomState(room);
            io.to(room.roomId).emit('game_over', { rankings: room.game.rankings });
            return;
        }

        if (post.captured) {
            emitRoomState(room);
        }

        if (post.quizType) {
            const delayBeforeQuiz = post.captured ? 700 : 250;
            scheduleRoomTimer(room, () => {
                if (room.phase !== 'PLAYING' || room.game.isGameOver) return;
                const fullQuiz = LudoEngine.pickRandomQuiz(post.quizType);
                room.privateQuiz = fullQuiz;
                room.game.state = 'QUIZ';
                room.game.currentQuiz = LudoEngine.sanitizeQuiz(fullQuiz);
                room.game.currentQuizType = post.quizType;
                emitRoomState(room);
                scheduleBotIfNeeded(room);
            }, delayBeforeQuiz);
        } else {
            const delayTurn = post.captured ? 700 : 250;
            scheduleRoomTimer(room, () => {
                if (room.phase !== 'PLAYING' || room.game.isGameOver) return;
                LudoEngine.finalizeTurnAfterAction(room.game, post.playerFinished);
                emitRoomState(room);
                scheduleBotIfNeeded(room);
            }, delayTurn);
        }
    }, stepDelay);

    return true;
}

function executeQuizSubmission(room, submission) {
    if (!room.privateQuiz || room.game.state !== 'QUIZ') return false;
    const activeTurn = room.game.currentTurn;
    const isCorrect = LudoEngine.gradeQuizSubmission(room.privateQuiz, submission);
    room.privateQuiz = null;

    const res = LudoEngine.applyQuizResult(room.game, isCorrect);
    if (!res.ok) return false;

    io.to(room.roomId).emit('quiz_feedback', { playerIndex: activeTurn, isCorrect });
    emitRoomState(room);

    scheduleRoomTimer(room, () => {
        if (room.phase !== 'PLAYING') return;
        if (res.gameOver) {
            room.phase = 'FINISHED';
            emitRoomState(room);
            io.to(room.roomId).emit('game_over', { rankings: room.game.rankings });
            return;
        }
        LudoEngine.finalizeTurnAfterAction(room.game, res.playerFinished);
        emitRoomState(room);
        scheduleBotIfNeeded(room);
    }, 1100);

    return true;
}

io.on('connection', (socket) => {
    socket.on('create_room', (payload) => {
        if (!payload || typeof payload !== 'object') {
            return socket.emit('room_error', { message: 'Permintaan tidak valid.' });
        }
        const playerToken = typeof payload.playerToken === 'string' && payload.playerToken.length >= 6
            ? payload.playerToken
            : socket.id;
        const playerName = sanitizeName(payload.playerName, 'Pemain 1');
        const mode = payload.mode === 'normal' ? 'normal' : 'quiz';
        const maxPlayers = Math.min(5, Math.max(2, parseInt(payload.maxPlayers, 10) || 5));
        const customCode = sanitizeRoomCode(payload.roomId);
        const roomId = (customCode && !rooms[customCode]) ? customCode : generateRoomCode();

        const room = {
            roomId,
            mode,
            maxPlayers,
            phase: 'LOBBY',
            hostToken: playerToken,
            seats: [
                {
                    playerIndex: 0,
                    name: playerName,
                    token: playerToken,
                    socketId: socket.id,
                    connected: true,
                    isBot: false
                }
            ],
            game: null,
            privateQuiz: null,
            timers: [],
            lastActivity: Date.now()
        };

        rooms[roomId] = room;
        socket.join(roomId);
        socket.emit('joined_room', { roomId, playerIndex: 0, playerToken });
        emitRoomState(room);
    });

    socket.on('join_room', (payload) => {
        if (!payload || typeof payload !== 'object') {
            return socket.emit('room_error', { message: 'Permintaan tidak valid.' });
        }
        const roomId = sanitizeRoomCode(payload.roomId);
        const room = rooms[roomId];
        if (!room) {
            return socket.emit('room_error', { message: `Room "${roomId || '-'}" tidak ditemukan.` });
        }

        const playerToken = typeof payload.playerToken === 'string' && payload.playerToken.length >= 6
            ? payload.playerToken
            : socket.id;
        const requestedName = sanitizeName(payload.playerName, '');

        // Cek reconnect dengan token yang sama
        let existingSeat = room.seats.find(s => s.token === playerToken && !s.isBot);
        if (existingSeat) {
            existingSeat.socketId = socket.id;
            existingSeat.connected = true;
            existingSeat.tempBot = false;
            if (requestedName) existingSeat.name = requestedName;
            socket.join(roomId);
            socket.emit('joined_room', { roomId, playerIndex: existingSeat.playerIndex, playerToken });
            emitRoomState(room);
            return;
        }

        if (room.phase !== 'LOBBY') {
            return socket.emit('room_error', { message: 'Permainan di room ini sudah dimulai.' });
        }

        const freeIndex = getNextFreePlayerIndex(room);
        if (freeIndex === -1) {
            return socket.emit('room_error', { message: `Room ${roomId} sudah penuh (${room.maxPlayers} pemain).` });
        }

        const seat = {
            playerIndex: freeIndex,
            name: requestedName || `Pemain ${freeIndex + 1}`,
            token: playerToken,
            socketId: socket.id,
            connected: true,
            isBot: false
        };
        room.seats.push(seat);
        room.seats.sort((a, b) => a.playerIndex - b.playerIndex);

        socket.join(roomId);
        socket.emit('joined_room', { roomId, playerIndex: freeIndex, playerToken });
        emitRoomState(room);
    });

    socket.on('update_room_settings', (payload) => {
        if (!payload || typeof payload !== 'object') return;
        const room = rooms[sanitizeRoomCode(payload.roomId)];
        if (!room || room.phase !== 'LOBBY') return;
        const seat = findSeatBySocket(room, socket.id);
        if (!seat || seat.token !== room.hostToken) return;

        if (payload.mode === 'normal' || payload.mode === 'quiz') {
            room.mode = payload.mode;
        }
        if (payload.maxPlayers !== undefined) {
            const minAllowed = Math.max(2, room.seats.reduce((m, s) => Math.max(m, s.playerIndex + 1), 0));
            const nextMax = parseInt(payload.maxPlayers, 10);
            if (Number.isInteger(nextMax) && nextMax >= minAllowed && nextMax <= 5) {
                room.maxPlayers = nextMax;
            }
        }
        emitRoomState(room);
    });

    socket.on('start_game', (payload) => {
        if (!payload || typeof payload !== 'object') return;
        const room = rooms[sanitizeRoomCode(payload.roomId)];
        if (!room || room.phase !== 'LOBBY') return;
        const seat = findSeatBySocket(room, socket.id);
        if (!seat || seat.token !== room.hostToken) {
            return socket.emit('room_error', { message: 'Hanya Host yang dapat memulai permainan.' });
        }

        const fillWithBots = Boolean(payload.fillWithBots);
        if (fillWithBots) {
            for (let i = 0; i < room.maxPlayers; i++) {
                if (!room.seats.some(s => s.playerIndex === i)) {
                    room.seats.push({
                        playerIndex: i,
                        name: `Bot ${LudoEngine.PLAYERS[i].name}`,
                        token: `bot-${i}`,
                        socketId: null,
                        connected: true,
                        isBot: true
                    });
                }
            }
            room.seats.sort((a, b) => a.playerIndex - b.playerIndex);
        }

        if (room.seats.length < 2) {
            return socket.emit('room_error', { message: 'Minimal 2 pemain untuk memulai (atau aktifkan isi slot kosong dengan Bot).' });
        }

        clearRoomTimers(room);
        const activePlayers = room.seats.map(s => s.playerIndex);
        room.game = LudoEngine.createInitialGameState({ mode: room.mode, activePlayers });
        room.privateQuiz = null;
        room.phase = 'PLAYING';

        emitRoomState(room);
        scheduleBotIfNeeded(room);
    });

    socket.on('restart_game', (payload) => {
        if (!payload || typeof payload !== 'object') return;
        const room = rooms[sanitizeRoomCode(payload.roomId)];
        if (!room) return;
        const seat = findSeatBySocket(room, socket.id);
        if (!seat || seat.token !== room.hostToken) {
            return socket.emit('room_error', { message: 'Hanya Host yang dapat mengulang permainan.' });
        }

        clearRoomTimers(room);
        const activePlayers = room.seats.map(s => s.playerIndex);
        room.game = LudoEngine.createInitialGameState({ mode: room.mode, activePlayers });
        room.privateQuiz = null;
        room.phase = 'PLAYING';
        emitRoomState(room);
        scheduleBotIfNeeded(room);
    });

    socket.on('roll_dice', (payload) => {
        if (!payload || typeof payload !== 'object') return;
        const room = rooms[sanitizeRoomCode(payload.roomId)];
        if (!room || room.phase !== 'PLAYING' || !room.game || room.game.isGameOver) return;

        const seat = findSeatBySocket(room, socket.id);
        if (!seat || seat.playerIndex !== room.game.currentTurn) return;

        const res = LudoEngine.applyRollDice(room.game);
        if (!res.ok) return;
        emitRoomState(room);

        if (res.outcome === 'THREE_SIXES' || res.outcome === 'NO_MOVES') {
            scheduleRoomTimer(room, () => {
                LudoEngine.finishNoMoveDelay(room.game, res.outcome);
                emitRoomState(room);
                scheduleBotIfNeeded(room);
            }, 950);
        }
    });

    socket.on('move_pawn', (payload) => {
        if (!payload || typeof payload !== 'object') return;
        const room = rooms[sanitizeRoomCode(payload.roomId)];
        if (!room || room.phase !== 'PLAYING' || !room.game || room.game.isGameOver) return;

        const seat = findSeatBySocket(room, socket.id);
        if (!seat || seat.playerIndex !== room.game.currentTurn) return;
        if (!Number.isInteger(payload.pawnIndex)) return;

        executeMoveSequence(room, payload.pawnIndex);
    });

    socket.on('submit_quiz', (payload) => {
        if (!payload || typeof payload !== 'object') return;
        const room = rooms[sanitizeRoomCode(payload.roomId)];
        if (!room || room.phase !== 'PLAYING' || !room.game || room.game.isGameOver) return;

        const seat = findSeatBySocket(room, socket.id);
        if (!seat || seat.playerIndex !== room.game.currentTurn) return;

        executeQuizSubmission(room, {
            selectedIndex: payload.selectedIndex,
            selectedPairs: payload.selectedPairs
        });
    });

    socket.on('leave_room', (payload) => {
        if (!payload || typeof payload !== 'object') return;
        const roomId = sanitizeRoomCode(payload.roomId);
        const room = rooms[roomId];
        if (!room) return;
        handlePlayerLeave(socket, room, true);
    });

    socket.on('disconnect', () => {
        for (const room of Object.values(rooms)) {
            const seat = findSeatBySocket(room, socket.id);
            if (seat) {
                handlePlayerLeave(socket, room, false);
            }
        }
    });
});

function handlePlayerLeave(socket, room, explicitLeave) {
    const seatIdx = room.seats.findIndex(s => s.socketId === socket.id);
    if (seatIdx === -1) return;
    const seat = room.seats[seatIdx];
    socket.leave(room.roomId);

    if (room.phase === 'LOBBY' || explicitLeave) {
        room.seats.splice(seatIdx, 1);
        if (room.seats.every(s => s.isBot)) {
            clearRoomTimers(room);
            delete rooms[room.roomId];
            return;
        }
        if (seat.token === room.hostToken) {
            const nextHuman = room.seats.find(s => !s.isBot);
            if (nextHuman) room.hostToken = nextHuman.token;
        }
        if (room.phase === 'PLAYING' && room.game && !room.game.isGameOver) {
            // Ubah kursi yang keluar menjadi Bot agar pemain lain tetap bisa lanjut
            seat.isBot = true;
            seat.connected = true;
            seat.socketId = null;
            seat.name = `${seat.name} (Bot)`;
            room.seats.push(seat);
            room.seats.sort((a, b) => a.playerIndex - b.playerIndex);
            scheduleBotIfNeeded(room);
        }
        emitRoomState(room);
        return;
    }

    // Disconnect mendadak saat bermain: tandai offline, auto-gerakkan jika sedang gilirannya > 15 detik
    seat.connected = false;
    seat.socketId = null;
    emitRoomState(room);

    if (room.phase === 'PLAYING' && room.game && !room.game.isGameOver && room.game.currentTurn === seat.playerIndex) {
        scheduleRoomTimer(room, () => {
            if (!seat.connected && room.phase === 'PLAYING' && room.game && room.game.currentTurn === seat.playerIndex) {
                seat.tempBot = true;
                scheduleBotIfNeeded(room);
            }
        }, 15000);
    }
}

setInterval(() => {
    const now = Date.now();
    for (const [id, room] of Object.entries(rooms)) {
        const hasConnectedHuman = room.seats.some(s => !s.isBot && s.connected);
        if (!hasConnectedHuman && now - room.lastActivity > ROOM_TTL_MS) {
            clearRoomTimers(room);
            delete rooms[id];
        }
    }
}, 60 * 1000);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`Server Ludo 5 Pemain berjalan di http://localhost:${PORT}`);
});
