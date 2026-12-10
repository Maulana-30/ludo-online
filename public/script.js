(function () {
    'use strict';

    const E = window.LudoEngine;
    const PLAYERS = E.PLAYERS;
    const START_INDICES = E.START_INDICES;

    // =================== AUDIO SFX ===================
    let sfxEnabled = true;
    let audioCtx = null;

    function playSfx(type) {
        if (!sfxEnabled) return;
        try {
            if (!audioCtx) {
                const Ctx = window.AudioContext || window.webkitAudioContext;
                if (!Ctx) return;
                audioCtx = new Ctx();
            }
            if (audioCtx.state === 'suspended') audioCtx.resume();

            const osc = audioCtx.createOscillator();
            const gain = audioCtx.createGain();
            osc.connect(gain);
            gain.connect(audioCtx.destination);

            const now = audioCtx.currentTime;
            if (type === 'roll') {
                osc.type = 'square';
                osc.frequency.setValueAtTime(250, now);
                osc.frequency.exponentialRampToValueAtTime(500, now + 0.1);
                gain.gain.setValueAtTime(0.08, now);
                gain.gain.exponentialRampToValueAtTime(0.008, now + 0.1);
                osc.start();
                osc.stop(now + 0.1);
            } else if (type === 'correct') {
                osc.type = 'sine';
                osc.frequency.setValueAtTime(420, now);
                osc.frequency.setValueAtTime(620, now + 0.1);
                osc.frequency.setValueAtTime(840, now + 0.2);
                gain.gain.setValueAtTime(0.16, now);
                gain.gain.linearRampToValueAtTime(0.008, now + 0.38);
                osc.start();
                osc.stop(now + 0.38);
            } else if (type === 'wrong') {
                osc.type = 'sawtooth';
                osc.frequency.setValueAtTime(250, now);
                osc.frequency.linearRampToValueAtTime(110, now + 0.28);
                gain.gain.setValueAtTime(0.14, now);
                gain.gain.linearRampToValueAtTime(0.008, now + 0.28);
                osc.start();
                osc.stop(now + 0.28);
            } else if (type === 'move') {
                osc.type = 'sine';
                osc.frequency.setValueAtTime(580, now);
                gain.gain.setValueAtTime(0.04, now);
                gain.gain.exponentialRampToValueAtTime(0.006, now + 0.05);
                osc.start();
                osc.stop(now + 0.05);
            }
        } catch (_e) {
            // Audio diblokir browser sebelum interaksi user
        }
    }

    window.toggleSfx = function () {
        sfxEnabled = !sfxEnabled;
        const btn = document.getElementById('sfx-toggle-btn');
        if (btn) btn.innerText = sfxEnabled ? '🔊 Suara: ON' : '🔇 Suara: OFF';
    };

    // =================== UTILITAS & TOKEN ===================
    let toastTimer = null;
    function showToast(msg, duration = 3000) {
        const el = document.getElementById('toast');
        if (!el) return;
        el.innerText = msg;
        el.classList.remove('hidden');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => el.classList.add('hidden'), duration);
    }

    function getPlayerToken() {
        let token = sessionStorage.getItem('ludo_player_token');
        if (!token) {
            token = 'tok-' + Math.random().toString(36).slice(2) + '-' + Date.now().toString(36);
            sessionStorage.setItem('ludo_player_token', token);
        }
        return token;
    }

    function getBackendBaseUrl() {
        const saved = (localStorage.getItem('ludo_backend_url') || '').trim();
        const cfg = (window.LUDO_CONFIG && window.LUDO_CONFIG.SERVER_URL ? window.LUDO_CONFIG.SERVER_URL : '').trim();
        const raw = saved || cfg;
        return raw ? raw.replace(/\/+$/, '') : '';
    }

    function updateBackendUrlStatus() {
        const input = document.getElementById('backend-url-input');
        const status = document.getElementById('backend-url-status');
        const base = getBackendBaseUrl();
        if (input && !input.value) input.value = base;
        if (status) {
            status.innerText = base
                ? `Terhubung ke Worker eksternal: ${base}`
                : `Menggunakan domain Worker saat ini (${window.location.origin}).`;
        }
    }

    window.saveBackendUrl = function () {
        const input = document.getElementById('backend-url-input');
        if (!input) return;
        const val = input.value.trim().replace(/\/+$/, '');
        if (val && !/^https?:\/\//i.test(val)) {
            return showToast('URL harus diawali http:// atau https://');
        }
        if (val) localStorage.setItem('ludo_backend_url', val);
        else localStorage.removeItem('ludo_backend_url');

        closeRoomWebSocket();
        updateBackendUrlStatus();
        showToast('URL Worker disimpan.');
    };

    // =================== STATE SESI & NAVIGASI ===================
    const session = {
        kind: 'offline', // 'online' | 'offline' | 'bot'
        roomId: null,
        myPlayerIndex: null,
        playerToken: getPlayerToken(),
        hostToken: null,
        seats: [], // [{ playerIndex, name, connected, isBot, isHost }]
        roomMode: 'normal',
        maxPlayers: 5,
        localPrivateQuiz: null,
        localTimers: []
    };

    let gameState = E.createInitialGameState({ mode: 'normal', activePlayers: [0, 1, 2, 3, 4] });
    let visualPawns = [];
    let drawLoopStarted = false;

    function showScreen(name) {
        ['menu', 'lobby', 'game'].forEach((s) => {
            const el = document.getElementById(`screen-${s}`);
            if (el) el.classList.toggle('hidden', s !== name);
        });
    }

    window.switchMenuTab = function (tab) {
        document.querySelectorAll('.mode-tab').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.tab === tab);
        });
        ['online', 'offline', 'bot'].forEach((t) => {
            const el = document.getElementById(`tab-${t}`);
            if (el) el.classList.toggle('hidden', t !== tab);
        });
    };

    window.renderOfflineNameInputs = function () {
        const count = parseInt(document.getElementById('offline-count')?.value, 10) || 5;
        const box = document.getElementById('offline-names-container');
        if (!box) return;
        box.innerHTML = '';
        for (let i = 0; i < count; i++) {
            const p = PLAYERS[i];
            const wrap = document.createElement('div');
            wrap.className = 'field';
            wrap.style.marginBottom = '0';
            wrap.innerHTML = `
                <label style="color: ${p.color};">Pemain ${i + 1} (${p.name})</label>
                <input id="offline-name-${i}" class="input" type="text" maxlength="16" value="${p.name}">
            `;
            box.appendChild(wrap);
        }
    };

    // =================== KONEKSI WEBSOCKET DURABLE OBJECTS ===================
    let ws = null;
    let wsPingTimer = null;
    let wsIntentionalClose = false;

    function getApiBaseUrl() {
        return getBackendBaseUrl() || window.location.origin;
    }

    function getWsUrl(roomId, playerName) {
        const base = getApiBaseUrl();
        const wsProtoBase = base.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
        const q = new URLSearchParams({
            room: roomId,
            token: session.playerToken,
            name: playerName || ''
        });
        return `${wsProtoBase}/ws?${q.toString()}`;
    }

    function wsSend(type, data = {}) {
        if (!ws || ws.readyState !== WebSocket.OPEN) {
            showToast('Koneksi WebSocket belum siap. Coba sebentar lagi.');
            return false;
        }
        ws.send(JSON.stringify({ type, ...data }));
        return true;
    }

    function closeRoomWebSocket() {
        wsIntentionalClose = true;
        clearInterval(wsPingTimer);
        wsPingTimer = null;
        if (ws) {
            try {
                ws.close(1000, 'Client closed');
            } catch {
                // abaikan
            }
            ws = null;
        }
    }

    function connectRoomWebSocket(roomId, playerName) {
        closeRoomWebSocket();
        wsIntentionalClose = false;

        const targetUrl = getWsUrl(roomId, playerName);
        ws = new WebSocket(targetUrl);

        ws.onopen = () => {
            clearInterval(wsPingTimer);
            wsPingTimer = setInterval(() => {
                if (ws && ws.readyState === WebSocket.OPEN) {
                    ws.send(JSON.stringify({ type: 'ping' }));
                }
            }, 25000);
        };

        ws.onmessage = (event) => {
            let msg;
            try {
                msg = JSON.parse(event.data);
            } catch {
                return;
            }

            if (msg.type === 'room_error') {
                showToast(msg.message || 'Terjadi kesalahan pada room.', 3500);
            } else if (msg.type === 'joined_room') {
                session.kind = 'online';
                session.roomId = msg.roomId;
                session.myPlayerIndex = msg.playerIndex;
                session.playerToken = msg.playerToken;
                const url = new URL(window.location.href);
                url.searchParams.set('room', msg.roomId);
                window.history.replaceState({}, '', url.toString());
            } else if (msg.type === 'room_state' && msg.room) {
                const room = msg.room;
                session.kind = 'online';
                session.roomId = room.roomId;
                session.hostToken = room.hostToken;
                session.seats = room.seats || [];
                session.roomMode = room.mode;
                session.maxPlayers = room.maxPlayers;

                if (room.phase === 'LOBBY') {
                    closeAllModals();
                    renderLobbyUI();
                    showScreen('lobby');
                } else if (room.game) {
                    gameState = room.game;
                    showScreen('game');
                    syncVisualPawns(true);
                    startDrawLoopIfNeeded();
                    updateGameUI();
                    handleQuizModalSync();
                }
            } else if (msg.type === 'quiz_feedback') {
                playSfx(msg.isCorrect ? 'correct' : 'wrong');
                showToast(msg.isCorrect ? '✅ Jawaban benar!' : '❌ Jawaban kurang tepat! (-3 langkah)', 2400);
            } else if (msg.type === 'game_over') {
                showVictoryModal(msg.rankings);
            }
        };

        ws.onerror = () => {
            showToast('Gagal terhubung ke server WebSocket.', 4000);
        };

        ws.onclose = () => {
            clearInterval(wsPingTimer);
            wsPingTimer = null;
            if (!wsIntentionalClose && session.kind === 'online' && session.roomId) {
                showToast('Koneksi terputus. Mencoba menyambung kembali...', 3000);
                const reconnectRoom = session.roomId;
                setTimeout(() => {
                    if (!wsIntentionalClose && session.kind === 'online' && session.roomId === reconnectRoom) {
                        connectRoomWebSocket(reconnectRoom, playerName);
                    }
                }, 2000);
            }
        };
    }

    // =================== AKSI LOBBY & ONLINE ===================
    window.createOnlineRoom = async function () {
        const playerName = (document.getElementById('online-name')?.value || '').trim() || 'Pemain 1';
        const mode = document.getElementById('online-create-mode')?.value || 'normal';
        const maxPlayers = parseInt(document.getElementById('online-create-max')?.value, 10) || 5;

        try {
            const res = await fetch(`${getApiBaseUrl()}/api/rooms`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    playerName,
                    playerToken: session.playerToken,
                    mode,
                    maxPlayers
                })
            });
            const data = await res.json();
            if (!res.ok || !data.roomId) {
                return showToast(data.error || 'Gagal membuat room.', 3500);
            }
            connectRoomWebSocket(data.roomId, playerName);
        } catch (_err) {
            showToast('Server online tidak dapat dijangkau. Gunakan Mode Offline atau periksa koneksi.', 4500);
        }
    };

    window.joinOnlineRoom = function () {
        const playerName = (document.getElementById('online-name')?.value || '').trim() || 'Pemain';
        const roomId = (document.getElementById('online-join-code')?.value || '').trim().toUpperCase();
        if (!roomId) {
            return showToast('Masukkan kode room terlebih dahulu.');
        }
        connectRoomWebSocket(roomId, playerName);
    };

    function isOnlineHost() {
        return session.kind === 'online' && session.hostToken === session.playerToken;
    }

    function renderLobbyUI() {
        const codeEl = document.getElementById('lobby-room-code');
        if (codeEl) codeEl.innerText = session.roomId || '------';

        const badge = document.getElementById('lobby-mode-badge');
        if (badge) {
            badge.innerText = session.roomMode === 'normal'
                ? '🎲 MODE LUDO NORMAL (5 PEMAIN)'
                : '🧮 MODE LUDO KUIS MATEMATIKA';
        }

        const countEl = document.getElementById('lobby-player-count');
        if (countEl) countEl.innerText = `${session.seats.length}/${session.maxPlayers}`;

        const listEl = document.getElementById('lobby-seats-list');
        if (listEl) {
            listEl.innerHTML = '';
            for (let i = 0; i < session.maxPlayers; i++) {
                const p = PLAYERS[i];
                const seat = session.seats.find((s) => s.playerIndex === i);
                const row = document.createElement('div');
                row.className = 'seat-item';

                if (seat) {
                    const tags = [];
                    if (seat.isHost) tags.push('<span class="pill pill-host">HOST</span>');
                    if (seat.playerIndex === session.myPlayerIndex) tags.push('<span class="pill pill-you">ANDA</span>');
                    if (seat.isBot) tags.push('<span class="pill pill-bot">BOT</span>');
                    if (!seat.connected) tags.push('<span class="pill pill-off">TERPUTUS</span>');

                    row.innerHTML = `
                        <div class="seat-left">
                            <span class="color-dot" style="background: ${p.color};"></span>
                            <div>
                                <strong style="color: ${p.color};">${seat.name}</strong>
                                <div style="font-size: 0.74rem; color: var(--muted);">Warna ${p.name}</div>
                            </div>
                        </div>
                        <div style="display: flex; gap: 6px; flex-wrap: wrap;">${tags.join('')}</div>
                    `;
                } else {
                    row.style.opacity = '0.55';
                    row.innerHTML = `
                        <div class="seat-left">
                            <span class="color-dot" style="background: ${p.color};"></span>
                            <span>Menunggu pemain (${p.name})...</span>
                        </div>
                        <span class="pill">KOSONG</span>
                    `;
                }
                listEl.appendChild(row);
            }
        }

        const host = isOnlineHost();
        const modeSel = document.getElementById('lobby-mode-select');
        const maxSel = document.getElementById('lobby-max-select');
        const startBtn = document.getElementById('lobby-start-btn');
        const botWrap = document.getElementById('lobby-bot-fill-wrap');
        const waitMsg = document.getElementById('lobby-wait-msg');

        if (modeSel) {
            modeSel.value = session.roomMode;
            modeSel.disabled = !host;
        }
        if (maxSel) {
            maxSel.value = String(session.maxPlayers);
            maxSel.disabled = !host;
        }
        if (startBtn) startBtn.classList.toggle('hidden', !host);
        if (botWrap) botWrap.classList.toggle('hidden', !host);
        if (waitMsg) waitMsg.classList.toggle('hidden', host);
    }

    window.updateLobbySettings = function () {
        if (!isOnlineHost()) return;
        const mode = document.getElementById('lobby-mode-select')?.value || 'normal';
        const maxPlayers = parseInt(document.getElementById('lobby-max-select')?.value, 10) || 5;
        wsSend('update_room_settings', { mode, maxPlayers });
    };

    window.startOnlineGame = function () {
        if (!isOnlineHost()) return;
        const fillWithBots = Boolean(document.getElementById('lobby-fill-bots')?.checked);
        wsSend('start_game', { fillWithBots });
    };

    window.leaveOnlineRoom = function () {
        if (ws && ws.readyState === WebSocket.OPEN && session.roomId) {
            wsSend('leave_room');
        }
        closeRoomWebSocket();
        resetToMenuState();
    };

    window.copyInviteLink = async function () {
        if (!session.roomId) return;
        const url = new URL(window.location.href);
        url.searchParams.set('room', session.roomId);
        const link = url.toString();
        try {
            await navigator.clipboard.writeText(link);
            showToast(`Link invite disalin! Kode: ${session.roomId}`);
        } catch (_e) {
            window.prompt('Salin link invite ini untuk teman Anda:', link);
        }
    };

    // =================== MODE OFFLINE & BOT LOKAL ===================
    function clearLocalTimers() {
        session.localTimers.forEach((id) => clearTimeout(id));
        session.localTimers = [];
    }

    function scheduleLocalTimer(fn, delayMs) {
        const id = setTimeout(() => {
            session.localTimers = session.localTimers.filter((t) => t !== id);
            fn();
        }, delayMs);
        session.localTimers.push(id);
    }

    window.startOfflineGame = function () {
        clearLocalTimers();
        const mode = document.getElementById('offline-mode')?.value || 'normal';
        const count = Math.min(5, Math.max(2, parseInt(document.getElementById('offline-count')?.value, 10) || 5));

        const seats = [];
        const activePlayers = [];
        for (let i = 0; i < count; i++) {
            const nameInput = document.getElementById(`offline-name-${i}`);
            const name = (nameInput?.value || '').trim() || PLAYERS[i].name;
            seats.push({ playerIndex: i, name, connected: true, isBot: false, isHost: i === 0 });
            activePlayers.push(i);
        }

        session.kind = 'offline';
        session.roomId = null;
        session.myPlayerIndex = null;
        session.seats = seats;
        session.roomMode = mode;
        session.localPrivateQuiz = null;

        gameState = E.createInitialGameState({ mode, activePlayers });
        visualPawns = [];
        closeAllModals();
        showScreen('game');
        syncVisualPawns(true);
        startDrawLoopIfNeeded();
        updateGameUI();
    };

    window.startBotGame = function () {
        clearLocalTimers();
        const mode = document.getElementById('bot-mode')?.value || 'normal';
        const total = Math.min(5, Math.max(2, parseInt(document.getElementById('bot-total-players')?.value, 10) || 5));
        const humanIndex = Math.min(4, Math.max(0, parseInt(document.getElementById('bot-player-color')?.value, 10) || 0));
        const humanName = (document.getElementById('bot-player-name')?.value || '').trim() || 'Anda';

        // Pilih seat aktif (pastikan warna pilihan user selalu masuk)
        const activePlayers = [humanIndex];
        for (let i = 0; i < 5 && activePlayers.length < total; i++) {
            if (!activePlayers.includes(i)) activePlayers.push(i);
        }
        activePlayers.sort((a, b) => a - b);

        const seats = activePlayers.map((idx) => ({
            playerIndex: idx,
            name: idx === humanIndex ? humanName : `Bot ${PLAYERS[idx].name}`,
            connected: true,
            isBot: idx !== humanIndex,
            isHost: idx === humanIndex
        }));

        session.kind = 'bot';
        session.roomId = null;
        session.myPlayerIndex = humanIndex;
        session.seats = seats;
        session.roomMode = mode;
        session.localPrivateQuiz = null;

        gameState = E.createInitialGameState({ mode, activePlayers });
        visualPawns = [];
        closeAllModals();
        showScreen('game');
        syncVisualPawns(true);
        startDrawLoopIfNeeded();
        updateGameUI();
        runLocalBotIfNeeded();
    };

    function runLocalBotIfNeeded() {
        if (session.kind === 'online' || gameState.isGameOver) return;
        const currentSeat = session.seats.find((s) => s.playerIndex === gameState.currentTurn);
        if (!currentSeat || !currentSeat.isBot) return;

        if (gameState.state === 'ROLL') {
            scheduleLocalTimer(() => {
                if (gameState.state !== 'ROLL') return;
                triggerLocalRoll();
            }, 650);
        } else if (gameState.state === 'WAIT_MOVE') {
            scheduleLocalTimer(() => {
                if (gameState.state !== 'WAIT_MOVE') return;
                const pawnId = E.chooseBotMove(gameState);
                if (pawnId !== null && pawnId !== undefined) triggerLocalMove(pawnId);
            }, 650);
        } else if (gameState.state === 'QUIZ' && session.localPrivateQuiz) {
            scheduleLocalTimer(() => {
                if (gameState.state !== 'QUIZ') return;
                const sub = E.chooseBotQuizSubmission(session.localPrivateQuiz);
                triggerLocalQuizSubmit(sub);
            }, 1100);
        }
    }

    function triggerLocalRoll() {
        const res = E.applyRollDice(gameState);
        if (!res.ok) return;
        animateDiceIcon();
        playSfx('roll');
        updateGameUI();

        if (res.outcome === 'THREE_SIXES' || res.outcome === 'NO_MOVES') {
            scheduleLocalTimer(() => {
                E.finishNoMoveDelay(gameState, res.outcome);
                updateGameUI();
                runLocalBotIfNeeded();
            }, 950);
        } else {
            runLocalBotIfNeeded();
        }
    }

    function triggerLocalMove(pawnId) {
        const moveRes = E.applyPawnMove(gameState, pawnId);
        if (!moveRes.ok) return;
        syncVisualPawns(false);
        updateGameUI();

        const stepDelay = moveRes.pawn.dist === 0 ? 450 : Math.min(1100, 260 + gameState.diceVal * 130);
        scheduleLocalTimer(() => {
            const post = E.resolvePostMove(gameState);
            syncVisualPawns(false);

            if (post.gameOver) {
                updateGameUI();
                showVictoryModal(gameState.rankings);
                return;
            }

            if (post.captured) {
                updateGameUI();
            }

            if (post.quizType) {
                scheduleLocalTimer(() => {
                    const fullQuiz = E.pickRandomQuiz(post.quizType);
                    session.localPrivateQuiz = fullQuiz;
                    gameState.state = 'QUIZ';
                    gameState.currentQuiz = E.sanitizeQuiz(fullQuiz);
                    gameState.currentQuizType = post.quizType;
                    updateGameUI();
                    handleQuizModalSync();
                    runLocalBotIfNeeded();
                }, post.captured ? 700 : 250);
            } else {
                scheduleLocalTimer(() => {
                    E.finalizeTurnAfterAction(gameState, post.playerFinished);
                    updateGameUI();
                    runLocalBotIfNeeded();
                }, post.captured ? 700 : 250);
            }
        }, stepDelay);
    }

    function triggerLocalQuizSubmit(submission) {
        if (!session.localPrivateQuiz || gameState.state !== 'QUIZ') return;
        const isCorrect = E.gradeQuizSubmission(session.localPrivateQuiz, submission);
        session.localPrivateQuiz = null;

        const res = E.applyQuizResult(gameState, isCorrect);
        if (!res.ok) return;

        playSfx(isCorrect ? 'correct' : 'wrong');
        showToast(isCorrect ? '✅ Jawaban benar!' : '❌ Jawaban kurang tepat! (-3 langkah)', 2400);
        closeQuizModal();
        syncVisualPawns(false);
        updateGameUI();

        scheduleLocalTimer(() => {
            if (res.gameOver) {
                updateGameUI();
                showVictoryModal(gameState.rankings);
                return;
            }
            E.finalizeTurnAfterAction(gameState, res.playerFinished);
            updateGameUI();
            runLocalBotIfNeeded();
        }, 1100);
    }

    // =================== KONTROL INPUT PEMAIN ===================
    function canCurrentUserAct() {
        if (!gameState || gameState.isGameOver) return false;
        const currentSeat = session.seats.find((s) => s.playerIndex === gameState.currentTurn);
        if (currentSeat && currentSeat.isBot) return false;
        if (session.kind === 'online') {
            return gameState.currentTurn === session.myPlayerIndex;
        }
        return true;
    }

    function animateDiceIcon() {
        const diceEl = document.getElementById('dice');
        if (!diceEl) return;
        diceEl.classList.remove('rolling');
        void diceEl.offsetWidth;
        diceEl.classList.add('rolling');
        setTimeout(() => diceEl.classList.remove('rolling'), 420);
    }

    window.handleRollClick = function () {
        if (!canCurrentUserAct() || gameState.state !== 'ROLL') return;
        if (session.kind === 'online') {
            const btn = document.getElementById('roll-btn');
            if (btn) btn.disabled = true;
            animateDiceIcon();
            playSfx('roll');
            wsSend('roll_dice');
        } else {
            triggerLocalRoll();
        }
    };

    window.requestRestartGame = function () {
        closeVictoryModal();
        if (session.kind === 'online') {
            if (!isOnlineHost()) {
                return showToast('Hanya Host yang dapat mengulang permainan.');
            }
            wsSend('restart_game');
        } else if (session.kind === 'bot') {
            window.startBotGame();
        } else {
            clearLocalTimers();
            const activePlayers = session.seats.map((s) => s.playerIndex);
            gameState = E.createInitialGameState({ mode: session.roomMode, activePlayers });
            session.localPrivateQuiz = null;
            visualPawns = [];
            syncVisualPawns(true);
            updateGameUI();
        }
    };

    window.exitToMenu = function () {
        if (session.kind === 'online') {
            window.leaveOnlineRoom();
        } else {
            resetToMenuState();
        }
    };

    function resetToMenuState() {
        clearLocalTimers();
        closeAllModals();
        session.roomId = null;
        session.myPlayerIndex = null;
        session.seats = [];
        session.localPrivateQuiz = null;
        const url = new URL(window.location.href);
        url.searchParams.delete('room');
        window.history.replaceState({}, '', url.toString());
        showScreen('menu');
    }

    // =================== MODAL KUIS & VICTORY ===================
    function closeQuizModal() {
        document.getElementById('quiz-modal')?.classList.remove('active');
    }

    function closeVictoryModal() {
        document.getElementById('victory-modal')?.classList.remove('active');
    }

    function closeAllModals() {
        closeQuizModal();
        closeVictoryModal();
    }

    function handleQuizModalSync() {
        const modal = document.getElementById('quiz-modal');
        if (!modal) return;
        if (gameState.state !== 'QUIZ' || !gameState.currentQuiz) {
            closeQuizModal();
            return;
        }
        renderQuizModal(gameState.currentQuiz, gameState.currentQuizType);
    }

    function renderQuizModal(quiz, quizType) {
        const modal = document.getElementById('quiz-modal');
        if (!modal || !quiz) return;

        const hintEl = document.getElementById('quiz-rule-hint');
        if (hintEl) {
            hintEl.innerHTML = quizType === 'tanya_akhir'
                ? 'Benar: <strong style="color:#34d399;">Tetap di tempat</strong> | Salah: <strong style="color:#f87171;">-3 Langkah</strong>'
                : 'Benar: <strong style="color:#34d399;">+3 Langkah</strong> | Salah: <strong style="color:#f87171;">-3 Langkah</strong>';
        }

        const icon = document.getElementById('quiz-icon');
        if (icon) {
            if (quiz.type === 'match') {
                icon.style.background = '#ec4899';
                icon.innerText = '★';
            } else {
                icon.style.background = '#f59e0b';
                icon.innerText = '?';
            }
        }

        const qEl = document.getElementById('quiz-q');
        if (qEl) qEl.innerText = quiz.q;

        const optsContainer = document.getElementById('quiz-opts');
        if (!optsContainer) return;
        optsContainer.innerHTML = '';

        const canAnswer = canCurrentUserAct();
        if (!canAnswer) {
            const seat = session.seats.find((s) => s.playerIndex === gameState.currentTurn);
            const name = seat ? seat.name : PLAYERS[gameState.currentTurn].name;
            optsContainer.innerHTML = `
                <div style="padding: 16px; border-radius: 12px; background: var(--surface-2); text-align: center; color: var(--muted);">
                    Menunggu <strong>${name}</strong> menjawab tantangan ini...
                </div>
            `;
            modal.classList.add('active');
            return;
        }

        const submitChoice = (submission) => {
            if (session.kind === 'online') {
                wsSend('submit_quiz', submission);
                closeQuizModal();
            } else {
                triggerLocalQuizSubmit(submission);
            }
        };

        if (quiz.type === 'match') {
            const wrap = document.createElement('div');
            quiz.pairs.forEach((pair, idx) => {
                const row = document.createElement('div');
                row.className = 'match-row';
                row.innerHTML = `
                    <span style="font-weight: 600; flex: 1;">${pair.left}</span>
                    <select id="match-opt-${idx}" class="select" style="flex: 1;">
                        <option value="" disabled selected>Pilih...</option>
                        ${quiz.options.map((opt) => `<option value="${opt}">${opt}</option>`).join('')}
                    </select>
                `;
                wrap.appendChild(row);
            });

            const submitBtn = document.createElement('button');
            submitBtn.type = 'button';
            submitBtn.className = 'btn btn-primary btn-full';
            submitBtn.style.marginTop = '10px';
            submitBtn.innerText = 'Kirim Jawaban';
            submitBtn.onclick = () => {
                const selectedPairs = [];
                for (let i = 0; i < quiz.pairs.length; i++) {
                    const val = document.getElementById(`match-opt-${i}`)?.value || '';
                    if (!val) return showToast('Harap lengkapi semua pasangan dahulu!');
                    selectedPairs.push(val);
                }
                submitChoice({ selectedPairs });
            };
            optsContainer.appendChild(wrap);
            optsContainer.appendChild(submitBtn);
        } else {
            quiz.options.forEach((opt, idx) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'quiz-opt';
                btn.innerText = `${String.fromCharCode(65 + idx)}. ${opt}`;
                btn.onclick = () => submitChoice({ selectedIndex: idx });
                optsContainer.appendChild(btn);
            });
        }

        modal.classList.add('active');
    }

    function showVictoryModal(rankings) {
        closeQuizModal();
        const winContent = document.getElementById('win-content');
        if (!winContent) return;

        const medals = ['🥇', '🥈', '🥉', '4️⃣', '5️⃣'];
        const listHtml = (rankings || []).map((pIdx, rank) => {
            const seat = session.seats.find((s) => s.playerIndex === pIdx);
            const displayName = seat ? `${seat.name} (${PLAYERS[pIdx].name})` : PLAYERS[pIdx].name;
            return `
                <li class="ranking-item">
                    <span>${medals[rank] || '🏁'} Peringkat ${rank + 1}</span>
                    <strong style="color: ${PLAYERS[pIdx].color};">${displayName}</strong>
                </li>
            `;
        }).join('');

        const canRestart = session.kind !== 'online' || isOnlineHost();
        winContent.innerHTML = `
            <h2 style="font-size: 1.5rem; font-weight: 900; color: #fbbf24;">🏆 Papan Peringkat Akhir</h2>
            <ul class="ranking-list">${listHtml}</ul>
            <div style="display: flex; gap: 10px; justify-content: center; flex-wrap: wrap;">
                ${canRestart ? '<button type="button" class="btn btn-emerald" onclick="requestRestartGame()">Main Lagi</button>' : ''}
                <button type="button" class="btn btn-secondary" onclick="exitToMenu()">Kembali ke Menu</button>
            </div>
        `;
        document.getElementById('victory-modal')?.classList.add('active');
    }

    // =================== KANVAS & RENDER PAPAN 5 PEMAIN ===================
    const canvas = document.getElementById('ludoCanvas');
    const ctx = canvas ? canvas.getContext('2d') : null;
    const CX = 500;
    const CY = 500;
    const S = 35;
    const R = (1.5 * S) / Math.tan((36 * Math.PI) / 180);

    function getRotatedPos(lx, ly, angleDeg) {
        const rad = (angleDeg * Math.PI) / 180;
        return {
            x: CX + lx * Math.cos(rad) - (-ly) * Math.sin(rad),
            y: CY + lx * Math.sin(rad) + (-ly) * Math.cos(rad)
        };
    }

    function getTileCenter(arm, col, row) {
        const lx = col * S;
        const ly = R + (row + 0.5) * S;
        return getRotatedPos(lx, ly, arm * 72);
    }

    const track = [];
    for (let arm = 0; arm < 5; arm++) {
        for (let r = 0; r <= 5; r++) {
            track.push({ arm, col: -1, row: r, special: r === 3 ? 'star' : null });
        }
        track.push({ arm, col: 0, row: 5, special: null });
        for (let r = 5; r >= 0; r--) {
            track.push({ arm, col: 1, row: r, special: null });
        }
    }

    const bases = [];
    for (let i = 0; i < 5; i++) {
        const v1 = getRotatedPos(1.5 * S, R, i * 72);
        const v2 = getRotatedPos(1.5 * S, R + 6 * S, i * 72);
        const v3 = getRotatedPos(-1.5 * S, R + 6 * S, (i + 1) * 72);
        const circleCenter = getRotatedPos(0, R + 4.2 * S, i * 72 + 36);
        bases.push({ v1, v2, v3, cx: circleCenter.x, cy: circleCenter.y });
    }

    function getTileKeyForPawn(p) {
        if (p.dist < 0) return `base-${p.player}`;
        if (p.dist >= E.FINISH_DIST) return `finish-${p.player}`;
        if (p.dist <= E.MAX_PUBLIC_DIST) {
            return `pub-${E.getGlobalTileIndex(p.player, p.dist)}`;
        }
        return `home-${p.player}-${p.dist}`;
    }

    function getClusterOffset(indexInGroup, groupSize) {
        if (groupSize <= 1) return [0, 0];
        if (groupSize === 2) return indexInGroup === 0 ? [-7, -3] : [7, 3];
        if (groupSize === 3) return [[-7, -5], [7, -5], [0, 7]][indexInGroup] || [0, 0];
        if (groupSize === 4) return [[-7, -7], [7, -7], [-7, 7], [7, 7]][indexInGroup] || [0, 0];
        const angle = (indexInGroup / groupSize) * Math.PI * 2;
        return [Math.cos(angle) * 8, Math.sin(angle) * 8];
    }

    function getPawnTarget(p, allPawns) {
        if (p.dist === -1) {
            const base = bases[p.player];
            const off = [[-14, -14], [14, -14], [-14, 14], [14, 14]];
            return { x: base.cx + off[p.id][0], y: base.cy + off[p.id][1] };
        }
        if (p.dist >= E.FINISH_DIST) {
            const triangleCenter = getRotatedPos(0, R * 0.65, p.player * 72);
            const pawnOffsets = [[-10, -10], [10, -10], [-10, 10], [10, 10]];
            return {
                x: triangleCenter.x + pawnOffsets[p.id][0],
                y: triangleCenter.y + pawnOffsets[p.id][1]
            };
        }

        let center;
        if (p.dist <= E.MAX_PUBLIC_DIST) {
            const gIdx = E.getGlobalTileIndex(p.player, p.dist);
            const tile = track[gIdx];
            center = getTileCenter(tile.arm, tile.col, tile.row);
        } else {
            const stepInHome = p.dist - E.HOME_START_DIST; // 0..4 => row 4..0
            const targetRow = Math.max(0, 4 - stepInHome);
            center = getTileCenter(p.player, 0, targetRow);
        }

        if (Array.isArray(allPawns)) {
            const key = getTileKeyForPawn(p);
            const group = allPawns.filter((o) => getTileKeyForPawn(o) === key);
            if (group.length > 1) {
                const idx = group.findIndex((o) => o.player === p.player && o.id === p.id);
                const [ox, oy] = getClusterOffset(idx, group.length);
                return { x: center.x + ox, y: center.y + oy };
            }
        }
        return center;
    }

    function syncVisualPawns(forceSnap) {
        const pawns = gameState.pawns || [];
        if (forceSnap || visualPawns.length !== pawns.length) {
            visualPawns = pawns.map((p) => {
                const t = getPawnTarget(p, pawns);
                return {
                    player: p.player,
                    id: p.id,
                    dist: p.dist,
                    targetDist: p.dist,
                    x: t.x,
                    y: t.y,
                    tx: t.x,
                    ty: t.y,
                    lastHop: 0
                };
            });
            return;
        }

        pawns.forEach((p) => {
            const vp = visualPawns.find((v) => v.player === p.player && v.id === p.id);
            if (!vp) return;
            vp.targetDist = p.dist;
            if (vp.dist === vp.targetDist) {
                const t = getPawnTarget(p, pawns);
                vp.tx = t.x;
                vp.ty = t.y;
            }
        });
    }

    function drawTile(arm, col, row, color, icon, iconColor) {
        ctx.save();
        ctx.translate(CX, CY);
        ctx.rotate(((arm * 72) * Math.PI) / 180);
        const lx = col * S;
        const ly = -(R + (row + 0.5) * S);
        ctx.translate(lx, ly);
        ctx.fillStyle = color;
        ctx.fillRect(-S / 2, -S / 2, S, S);
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = '#1e293b';
        ctx.strokeRect(-S / 2, -S / 2, S, S);

        if (icon) {
            ctx.save();
            ctx.fillStyle = iconColor;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            if (icon === '?') {
                ctx.font = `900 ${S * 0.72}px system-ui, sans-serif`;
                ctx.rotate(Math.PI);
                ctx.fillText(icon, 0, 0);
            } else {
                ctx.font = `900 ${S * 0.6}px system-ui, sans-serif`;
                ctx.fillText(icon, 0, 1);
            }
            ctx.restore();
        }
        ctx.restore();
    }

    function drawInsideArrow(arm, col, row, fillColor) {
        ctx.save();
        ctx.translate(CX, CY);
        ctx.rotate(((arm * 72) * Math.PI) / 180);
        const lx = col * S;
        const ly = -(R + (row + 0.5) * S);
        ctx.translate(lx, ly);
        ctx.fillStyle = fillColor;
        ctx.beginPath();
        ctx.moveTo(0, 11);
        ctx.lineTo(-8, -2);
        ctx.lineTo(-3, -2);
        ctx.lineTo(-3, -11);
        ctx.lineTo(3, -11);
        ctx.lineTo(3, -2);
        ctx.lineTo(8, -2);
        ctx.closePath();
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
        ctx.restore();
    }

    function startDrawLoopIfNeeded() {
        if (!drawLoopStarted && ctx) {
            drawLoopStarted = true;
            requestAnimationFrame(drawLoop);
        }
    }

    function drawLoop() {
        if (!ctx) return;
        ctx.clearRect(0, 0, canvas.width, canvas.height);

        // Gambar 5 Markas Pemain
        for (let i = 0; i < 5; i++) {
            const b = bases[i];
            const isActiveSeat = (gameState.activePlayers || []).includes(i);
            ctx.save();
            if (!isActiveSeat) ctx.globalAlpha = 0.35;
            ctx.beginPath();
            ctx.moveTo(b.v1.x, b.v1.y);
            ctx.lineTo(b.v2.x, b.v2.y);
            ctx.lineTo(b.v3.x, b.v3.y);
            ctx.closePath();
            ctx.fillStyle = PLAYERS[i].color;
            ctx.fill();
            ctx.lineWidth = 4;
            ctx.strokeStyle = PLAYERS[i].hex;
            ctx.stroke();

            ctx.beginPath();
            ctx.arc(b.cx, b.cy, S * 1.1, 0, Math.PI * 2);
            ctx.fillStyle = '#f8fafc';
            ctx.fill();
            ctx.lineWidth = 4;
            ctx.strokeStyle = '#1e293b';
            ctx.stroke();
            ctx.restore();
        }

        // Gambar Lintasan Utama 65 Petak
        track.forEach((t, idx) => {
            let color = '#f8fafc';
            let icon = '';
            let iColor = '';
            if (t.special === 'star') {
                color = gameState.mode === 'quiz' ? '#ec4899' : '#e2e8f0';
                icon = '★';
                iColor = gameState.mode === 'quiz' ? '#ffffff' : '#0f172a';
            }
            for (let pIdx = 0; pIdx < START_INDICES.length; pIdx++) {
                if (idx === START_INDICES[pIdx]) {
                    color = PLAYERS[pIdx].color;
                    icon = '★';
                    iColor = '#ffffff';
                    break;
                }
            }
            drawTile(t.arm, t.col, t.row, color, icon, iColor);
        });

        // Gambar Lajur Rumah (Home Stretch)
        for (let arm = 0; arm < 5; arm++) {
            for (let r = 0; r <= 4; r++) {
                let icon = null;
                let iconColor = null;
                if (gameState.mode === 'quiz' && (r === 0 || r === 2 || r === 4)) {
                    icon = '?';
                    iconColor = '#ffffff';
                }
                drawTile(arm, 0, r, PLAYERS[arm].color, icon, iconColor);
            }
        }

        // Segitiga Finish Tengah
        for (let i = 0; i < 5; i++) {
            ctx.beginPath();
            ctx.moveTo(CX, CY);
            const ptLeft = getRotatedPos(-1.5 * S, R, i * 72);
            const ptRight = getRotatedPos(1.5 * S, R, i * 72);
            ctx.lineTo(ptLeft.x, ptLeft.y);
            ctx.lineTo(ptRight.x, ptRight.y);
            ctx.closePath();
            ctx.fillStyle = PLAYERS[i].color;
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = '#334155';
            ctx.stroke();
        }

        // Panah masuk sesuai warna masing-masing lengan
        for (let arm = 0; arm < 5; arm++) {
            drawInsideArrow(arm, 0, 5, PLAYERS[arm].color);
        }

        // Animasi & Render Pion
        const now = Date.now();
        const userCanMoveNow = canCurrentUserAct() && gameState.state === 'WAIT_MOVE';

        visualPawns.forEach((vp) => {
            const dx = vp.tx - vp.x;
            const dy = vp.ty - vp.y;
            const isMoving = Math.abs(dx) > 1.5 || Math.abs(dy) > 1.5;

            if (isMoving) {
                vp.x += dx * 0.22;
                vp.y += dy * 0.22;
            } else {
                vp.x = vp.tx;
                vp.y = vp.ty;

                if (vp.dist !== vp.targetDist) {
                    if (!vp.lastHop || now - vp.lastHop > 140) {
                        vp.lastHop = now;
                        if (vp.targetDist === -1) {
                            vp.dist = -1;
                        } else {
                            vp.dist += vp.targetDist > vp.dist ? 1 : -1;
                        }
                        const t = getPawnTarget(
                            { player: vp.player, id: vp.id, dist: vp.dist },
                            vp.dist === vp.targetDist ? gameState.pawns : null
                        );
                        vp.tx = t.x;
                        vp.ty = t.y;
                        if (vp.dist !== -1) playSfx('move');
                    }
                }
            }

            // Bayangan & Lingkaran Pion
            ctx.beginPath();
            ctx.arc(vp.x, vp.y + 3, S * 0.34, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(0,0,0,0.55)';
            ctx.fill();

            ctx.beginPath();
            ctx.arc(vp.x, vp.y, S * 0.34, 0, Math.PI * 2);
            ctx.fillStyle = PLAYERS[vp.player].hex;
            ctx.fill();
            ctx.lineWidth = 2.5;
            ctx.strokeStyle = '#ffffff';
            ctx.stroke();

            // Highlight pion yang bisa jalan
            const pState = (gameState.pawns || []).find((p) => p.player === vp.player && p.id === vp.id);
            const pCanMove = pState ? E.canPawnMove(pState, gameState.diceVal) : false;
            if (userCanMoveNow && vp.player === gameState.currentTurn && pCanMove) {
                ctx.beginPath();
                ctx.arc(vp.x, vp.y, S * 0.54, 0, Math.PI * 2);
                ctx.lineWidth = 3;
                ctx.strokeStyle = '#facc15';
                ctx.setLineDash([4, 4]);
                ctx.stroke();
                ctx.setLineDash([]);
            }
        });

        requestAnimationFrame(drawLoop);
    }

    function getCanvasCoords(e) {
        const rect = canvas.getBoundingClientRect();
        const scale = canvas.width / rect.width;
        return {
            cx: (e.clientX - rect.left) * scale,
            cy: (e.clientY - rect.top) * scale
        };
    }

    function findHoveredMovablePawn(cx, cy) {
        if (!canCurrentUserAct() || gameState.state !== 'WAIT_MOVE') return null;
        for (const p of gameState.pawns) {
            if (p.player === gameState.currentTurn && E.canPawnMove(p, gameState.diceVal)) {
                const vp = visualPawns.find((v) => v.player === p.player && v.id === p.id);
                const pos = vp ? { x: vp.x, y: vp.y } : getPawnTarget(p, gameState.pawns);
                if (Math.hypot(pos.x - cx, pos.y - cy) < S * 0.85) {
                    return p;
                }
            }
        }
        return null;
    }

    if (canvas) {
        canvas.addEventListener('mousemove', (e) => {
            const { cx, cy } = getCanvasCoords(e);
            const hit = findHoveredMovablePawn(cx, cy);
            canvas.style.cursor = hit ? 'pointer' : 'default';
        });

        canvas.addEventListener('click', (e) => {
            const { cx, cy } = getCanvasCoords(e);
            const clickedPawn = findHoveredMovablePawn(cx, cy);
            if (!clickedPawn) return;

            if (session.kind === 'online') {
                wsSend('move_pawn', { pawnIndex: clickedPawn.id });
            } else {
                triggerLocalMove(clickedPawn.id);
            }
        });
    }

    // =================== UPDATE UI SIDEBAR & TOPBAR ===================
    function updateGameUI() {
        const currentP = PLAYERS[gameState.currentTurn] || PLAYERS[0];
        const currentSeat = session.seats.find((s) => s.playerIndex === gameState.currentTurn);
        const displayName = currentSeat ? `${currentSeat.name} (${currentP.name})` : currentP.name;

        const modePill = document.getElementById('game-mode-pill');
        if (modePill) {
            modePill.innerText = gameState.mode === 'normal' ? '🎲 Ludo Normal' : '🧮 Ludo Kuis';
        }

        const seatPill = document.getElementById('game-seat-pill');
        if (seatPill) {
            if (session.kind === 'online' && session.myPlayerIndex !== null) {
                seatPill.innerText = `Anda: ${PLAYERS[session.myPlayerIndex].name}`;
                seatPill.style.border = `1px solid ${PLAYERS[session.myPlayerIndex].color}`;
            } else if (session.kind === 'bot' && session.myPlayerIndex !== null) {
                seatPill.innerText = `Anda: ${PLAYERS[session.myPlayerIndex].name} (vs Bot)`;
            } else {
                seatPill.innerText = 'Mode Offline Pass & Play';
            }
        }

        const roomPill = document.getElementById('game-room-pill');
        const inviteBtn = document.getElementById('game-copy-invite-btn');
        if (roomPill && inviteBtn) {
            const isOnline = session.kind === 'online' && session.roomId;
            roomPill.classList.toggle('hidden', !isOnline);
            inviteBtn.classList.toggle('hidden', !isOnline);
            if (isOnline) roomPill.innerText = `ROOM: ${session.roomId}`;
        }

        const restartBtn = document.getElementById('restart-btn');
        if (restartBtn) {
            restartBtn.classList.toggle('hidden', session.kind === 'online' && !isOnlineHost());
        }

        const box = document.getElementById('turn-color-box');
        if (box) {
            box.style.backgroundColor = currentP.color;
            box.innerText = currentP.name[0];
        }
        const nameEl = document.getElementById('turn-name');
        if (nameEl) {
            nameEl.innerText = displayName;
            nameEl.style.color = currentP.color;
        }

        const faces = ['⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];
        const diceEl = document.getElementById('dice');
        if (diceEl) {
            diceEl.innerText = faces[gameState.diceVal - 1] || '⚀';
            diceEl.style.color = currentP.color;
        }

        const btn = document.getElementById('roll-btn');
        const hint = document.getElementById('action-hint');
        const canAct = canCurrentUserAct();

        if (btn) btn.disabled = !(canAct && gameState.state === 'ROLL');

        if (hint) {
            if (gameState.isGameOver) {
                hint.innerText = 'Permainan selesai!';
                hint.style.color = '#fbbf24';
            } else if (!canAct) {
                hint.innerText = `Menunggu giliran ${displayName}...`;
                hint.style.color = '#94a3b8';
            } else if (gameState.state === 'ROLL') {
                hint.innerText = 'Giliran Anda! Klik Kocok Dadu.';
                hint.style.color = '#60a5fa';
            } else if (gameState.state === 'WAIT_MOVE') {
                hint.innerText = `Pilih pion yang berkedip untuk maju ${gameState.diceVal} langkah.`;
                hint.style.color = '#34d399';
            } else if (gameState.state === 'ANIMATING') {
                hint.innerText = 'Pion sedang berjalan...';
                hint.style.color = '#facc15';
            } else if (gameState.state === 'QUIZ') {
                hint.innerText = 'Jawab kuis terlebih dahulu!';
                hint.style.color = '#ec4899';
            }
        }

        const feedEl = document.getElementById('event-feed');
        if (feedEl && gameState.lastEventText) {
            feedEl.innerText = gameState.lastEventText;
        }

        // Daftar progres pemain
        const progList = document.getElementById('player-progress-list');
        if (progList) {
            progList.innerHTML = '';
            (gameState.activePlayers || []).forEach((pIdx) => {
                const p = PLAYERS[pIdx];
                const seat = session.seats.find((s) => s.playerIndex === pIdx);
                const finished = (gameState.pawns || []).filter((pw) => pw.player === pIdx && pw.dist >= E.FINISH_DIST).length;
                const rankIdx = (gameState.rankings || []).indexOf(pIdx);
                const item = document.createElement('div');
                item.className = 'player-progress-item' + (gameState.currentTurn === pIdx && !gameState.isGameOver ? ' is-turn' : '');
                const statusBadge = rankIdx !== -1
                    ? `<span class="pill pill-host">Juara #${rankIdx + 1}</span>`
                    : `<span class="pill">${finished}/4 Finish</span>`;

                const tags = [];
                if (seat?.isBot) tags.push('🤖');
                if (seat && !seat.connected) tags.push('(Offline)');
                item.innerHTML = `
                    <div style="display:flex; align-items:center; gap:8px;">
                        <span class="color-dot" style="background:${p.color}; width:14px; height:14px;"></span>
                        <strong style="color:${p.color};">${seat ? seat.name : p.name}</strong>
                        <span style="font-size:0.76rem; color:var(--muted);">${tags.join(' ')}</span>
                    </div>
                    ${statusBadge}
                `;
                progList.appendChild(item);
            });
        }

        // Legenda dinamis sesuai mode
        const legendEl = document.getElementById('legend-list');
        if (legendEl) {
            if (gameState.mode === 'normal') {
                legendEl.innerHTML = `
                    <div class="legend-row">
                        <span class="legend-badge" style="background:#3b82f6;">★</span>
                        <span><strong>Petak Start & Bintang:</strong> Zona aman (tidak bisa dimakan).</span>
                    </div>
                    <div class="legend-row">
                        <span class="legend-badge" style="background:#10b981;">6</span>
                        <span><strong>Angka 6 / Makan Lawan:</strong> Keluar markas & bonus kocok dadu (maks. 3x angka 6 beruntun).</span>
                    </div>
                `;
            } else {
                legendEl.innerHTML = `
                    <div class="legend-row">
                        <span class="legend-badge" style="background:#ec4899;">★</span>
                        <span><strong>Petak Bintang:</strong> Zona aman + Kuis Pasangan (+3 / -3 langkah).</span>
                    </div>
                    <div class="legend-row">
                        <span class="legend-badge" style="background:#f59e0b;">?</span>
                        <span><strong>Petak Home Stretch:</strong> Kuis Relasi & Fungsi (+3 / -3 langkah).</span>
                    </div>
                `;
            }
        }
    }

    // =================== INISIALISASI AWAL ===================
    function initApp() {
        window.renderOfflineNameInputs();
        updateBackendUrlStatus();

        // Cek link invite ?room=XXXXXX
        const params = new URLSearchParams(window.location.search);
        const inviteRoom = (params.get('room') || '').trim().toUpperCase();
        if (inviteRoom) {
            window.switchMenuTab('online');
            const codeInput = document.getElementById('online-join-code');
            if (codeInput) codeInput.value = inviteRoom;
            showToast(`Kode room ${inviteRoom} terdeteksi! Masukkan nama lalu klik Gabung Room.`, 4500);
        }

        // Daftarkan Service Worker untuk dukungan Offline
        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.register('/sw.js').catch(() => {});
        }
    }

    initApp();
})();
