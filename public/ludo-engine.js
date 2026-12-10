(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.LudoEngine = factory();
    }
}(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const PLAYERS = [
        { id: 0, name: 'Biru', color: '#3b82f6', hex: '#1d4ed8', light: '#93c5fd' },
        { id: 1, name: 'Kuning', color: '#eab308', hex: '#a16207', light: '#fde047' },
        { id: 2, name: 'Merah', color: '#ef4444', hex: '#b91c1c', light: '#fca5a5' },
        { id: 3, name: 'Hijau', color: '#22c55e', hex: '#15803d', light: '#86efac' },
        { id: 4, name: 'Oranye', color: '#f97316', hex: '#c2410c', light: '#fdba74' }
    ];

    const TRACK_LENGTH = 65;
    const START_INDICES = [8, 21, 34, 47, 60];
    const STAR_INDICES = [3, 16, 29, 42, 55];
    const MAX_PUBLIC_DIST = 63; // 0..63 berada di lintasan publik 65 petak (63 = petak belok col 0, row 5)
    const HOME_START_DIST = 64; // 64..68 berada di lajur rumah warna masing-masing (row 4..0)
    const FINISH_DIST = 69;

    const QUIZ_TANYA = [
        {
            type: 'mcq',
            q: "Diketahui himpunan A = {1, 2, 3} dan B = {2, 4, 6}. Relasi dari A ke B adalah 'setengah dari'. Pasangan berurutan yang tepat adalah ....",
            options: ["{(2, 1), (4, 2), (6, 3)}", "{(1, 2), (2, 4), (3, 6)}", "{(1, 4), (2, 6), (3, 2)}", "{(1, 1), (2, 2), (3, 3)}"],
            answer: 1
        },
        {
            type: 'mcq',
            q: "Diketahui A = {1, 2, 3} dan B = {a, b, c}. Manakah yang merupakan fungsi dari A ke B?",
            options: ["{(1, a), (2, b)}", "{(1, a), (1, b), (2, c), (3, a)}", "{(1, a), (2, b), (3, c)}", "{(1, a), (2, b), (2, c), (3, a)}"],
            answer: 2
        },
        {
            type: 'mcq',
            q: "Diketahui A = {1, 2, 3, 4} dan B = {1, 4, 9, 16, 25}. Relasi dari A ke B adalah 'kuadrat dari'. Himpunan pasangan berurutan yang benar adalah ....",
            options: ["{(1, 1), (4, 2), (9, 3), (16, 4)}", "{(1, 1), (2, 4), (3, 9), (4, 16)}", "{(1, 1), (2, 4), (3, 9), (4, 16), (5, 25)}", "{(1, 2), (2, 3), (3, 4), (4, 5)}"],
            answer: 1
        },
        {
            type: 'mcq',
            q: "Diketahui A = {1, 2, 3, 4} dan B = {2, 3, 4, 5, 6}. Relasi dari A ke B adalah 'kurang dari'. Banyak pasangan berurutan dalam relasi tersebut adalah ....",
            options: ["4", "6", "14", "10"],
            answer: 2
        },
        {
            type: 'mcq',
            q: "Diketahui fungsi f : A → B, dengan A = {1, 2, 3}, B = {2, 4, 6, 8}, dan f(x) = 2x. Range fungsi tersebut adalah ....",
            options: ["{1, 2, 3}", "{2, 4, 6}", "{2, 4, 6, 8}", "{4, 6, 8}"],
            answer: 1
        },
        {
            type: 'mcq',
            q: "Diketahui fungsi f(x) = x² dengan domain A = {-2, -1, 0, 1, 2}. Range fungsi tersebut adalah ....",
            options: ["{-4, -1, 0, 1, 4}", "{-2, -1, 0, 1, 2}", "{0, 1, 2, 4}", "{0, 1, 4}"],
            answer: 3
        },
        {
            type: 'mcq',
            q: "Diketahui fungsi f(x) = 3x + 1. Jika f(a) = 16, nilai a adalah ....",
            options: ["3", "4", "5", "6"],
            answer: 2
        },
        {
            type: 'mcq',
            q: "Diketahui fungsi f(x) = 2x + 3 dengan domain A = {1, 2, 3, 4}. Jika kodomainnya B = {3, 5, 7, 9, 11}, pernyataan yang benar adalah ....",
            options: ["Range = {3, 5, 7, 9}, dan 11 bukan range.", "Range = {3, 5, 7, 9, 11}", "Range = {2, 4, 6, 8}.", "Range = {5, 7, 9, 11}."],
            answer: 3
        }
    ];

    const QUIZ_BINTANG = [
        { type: 'match', q: "Tantangan Pasangan: Hewan & Makanannya", pairs: [{ left: "Sapi", answer: "Rumput" }, { left: "Ayam", answer: "Biji-bijian" }, { left: "Kelinci", answer: "Wortel" }], options: ["Rumput", "Biji-bijian", "Wortel"] },
        { type: 'match', q: "Tantangan Pasangan: Kendaraan & Roda", pairs: [{ left: "Sepeda", answer: "2 roda" }, { left: "Mobil", answer: "4 roda" }, { left: "Motor", answer: "2 roda" }], options: ["2 roda", "3 roda", "4 roda"] },
        { type: 'match', q: "Tantangan Pasangan: Benda & Bentuknya", pairs: [{ left: "Koin", answer: "Lingkaran" }, { left: "Papan tulis", answer: "Persegi panjang" }, { left: "Buku", answer: "Persegi panjang" }], options: ["Lingkaran", "Persegi panjang", "Persegi"] },
        { type: 'match', q: "Tantangan Pasangan: Kendaraan & Tempat", pairs: [{ left: "Mobil", answer: "Jalan raya" }, { left: "Pesawat", answer: "Udara" }, { left: "Kapal", answer: "Laut" }], options: ["Jalan raya", "Udara", "Laut"] },
        { type: 'match', q: "Tantangan Pasangan: Alat & Kegunaannya", pairs: [{ left: "Kompor", answer: "Memasak" }, { left: "Kipas angin", answer: "Menyejukkan" }, { left: "Lampu", answer: "Menerangi" }], options: ["Memasak", "Menyejukkan", "Menerangi"] }
    ];

    function normalizeActivePlayers(activePlayers) {
        if (!Array.isArray(activePlayers) || activePlayers.length < 2) {
            return [0, 1, 2, 3, 4];
        }
        const unique = [...new Set(activePlayers.filter(p => Number.isInteger(p) && p >= 0 && p < 5))];
        unique.sort((a, b) => a - b);
        return unique.length >= 2 ? unique : [0, 1, 2, 3, 4];
    }

    function createInitialGameState(options = {}) {
        const mode = options.mode === 'normal' ? 'normal' : 'quiz';
        const activePlayers = normalizeActivePlayers(options.activePlayers);
        const pawns = [];
        for (const p of activePlayers) {
            for (let i = 0; i < 4; i++) {
                pawns.push({ player: p, id: i, dist: -1 });
            }
        }
        return {
            mode,
            activePlayers,
            pawns,
            currentTurn: activePlayers[0],
            diceVal: 1,
            consecutiveSixes: 0,
            state: 'ROLL', // ROLL | WAIT_MOVE | ANIMATING | QUIZ | GAME_OVER
            rankings: [],
            activePawnId: null,
            lastMoveCaptured: false,
            lastEventText: 'Kocok dadu untuk memulai permainan!',
            isGameOver: false,
            currentQuiz: null,
            currentQuizType: null
        };
    }

    function getGlobalTileIndex(playerIndex, dist) {
        if (dist < 0 || dist > MAX_PUBLIC_DIST) return null;
        return (START_INDICES[playerIndex] + dist) % TRACK_LENGTH;
    }

    function isSafeGlobalTile(gIdx) {
        if (gIdx === null || gIdx === undefined) return false;
        return START_INDICES.includes(gIdx) || STAR_INDICES.includes(gIdx);
    }

    function canPawnMove(pawn, diceVal) {
        if (!pawn || pawn.dist >= FINISH_DIST) return false;
        if (pawn.dist === -1) return diceVal === 6;
        return pawn.dist + diceVal <= FINISH_DIST;
    }

    function getMovablePawnIds(state, playerIndex, diceVal) {
        return state.pawns
            .filter(p => p.player === playerIndex && canPawnMove(p, diceVal))
            .map(p => p.id);
    }

    function getNextActiveTurn(state, fromPlayer) {
        const active = state.activePlayers;
        if (!active || active.length === 0) return 0;
        const startPos = active.indexOf(fromPlayer);
        const baseIdx = startPos === -1 ? 0 : startPos;
        for (let step = 1; step <= active.length; step++) {
            const candidate = active[(baseIdx + step) % active.length];
            if (!state.rankings.includes(candidate)) {
                return candidate;
            }
        }
        return active[0];
    }

    function advanceTurn(state) {
        state.consecutiveSixes = 0;
        state.lastMoveCaptured = false;
        state.activePawnId = null;
        state.currentTurn = getNextActiveTurn(state, state.currentTurn);
        state.state = 'ROLL';
    }

    function checkAndRecordFinish(state, playerIndex) {
        const finishedCount = state.pawns.filter(p => p.player === playerIndex && p.dist >= FINISH_DIST).length;
        if (finishedCount === 4 && !state.rankings.includes(playerIndex)) {
            state.rankings.push(playerIndex);
            const remaining = state.activePlayers.filter(p => !state.rankings.includes(p));
            if (remaining.length <= 1) {
                if (remaining.length === 1) {
                    state.rankings.push(remaining[0]);
                }
                state.isGameOver = true;
                state.state = 'GAME_OVER';
                return { playerFinished: true, gameOver: true };
            }
            return { playerFinished: true, gameOver: false };
        }
        return { playerFinished: false, gameOver: false };
    }

    function applyRollDice(state, forcedVal) {
        if (!state || state.state !== 'ROLL' || state.isGameOver) {
            return { ok: false, reason: 'Bukan fase kocok dadu' };
        }
        const diceVal = (Number.isInteger(forcedVal) && forcedVal >= 1 && forcedVal <= 6)
            ? forcedVal
            : Math.floor(Math.random() * 6) + 1;

        state.diceVal = diceVal;

        if (diceVal === 6) {
            state.consecutiveSixes += 1;
            if (state.consecutiveSixes >= 3) {
                state.state = 'ANIMATING';
                state.lastEventText = `${PLAYERS[state.currentTurn].name} dapat angka 6 tiga kali berturut-turut! Giliran hangus.`;
                return { ok: true, outcome: 'THREE_SIXES', diceVal };
            }
        } else {
            state.consecutiveSixes = 0;
        }

        const movableIds = getMovablePawnIds(state, state.currentTurn, diceVal);
        if (movableIds.length === 0) {
            state.state = 'ANIMATING';
            state.lastEventText = `${PLAYERS[state.currentTurn].name} melempar ${diceVal} — tidak ada pion yang bisa jalan.`;
            return { ok: true, outcome: 'NO_MOVES', diceVal };
        }

        state.state = 'WAIT_MOVE';
        state.lastEventText = `${PLAYERS[state.currentTurn].name} melempar ${diceVal} — pilih pion!`;
        return { ok: true, outcome: 'WAIT_MOVE', diceVal, movableIds };
    }

    function finishNoMoveDelay(state, outcome) {
        if (!state || state.isGameOver) return;
        if (outcome === 'THREE_SIXES' || state.diceVal !== 6) {
            advanceTurn(state);
        } else {
            state.state = 'ROLL';
            state.lastEventText = `${PLAYERS[state.currentTurn].name} dapat 6, kocok lagi!`;
        }
    }

    function applyPawnMove(state, pawnId) {
        if (!state || state.state !== 'WAIT_MOVE' || state.isGameOver) {
            return { ok: false, reason: 'Bukan fase jalan pion' };
        }
        const pawn = state.pawns.find(p => p.player === state.currentTurn && p.id === pawnId);
        if (!pawn || !canPawnMove(pawn, state.diceVal)) {
            return { ok: false, reason: 'Pion tidak bisa digerakkan dengan angka dadu ini' };
        }

        const fromBase = pawn.dist === -1;
        if (fromBase) {
            pawn.dist = 0;
        } else {
            pawn.dist += state.diceVal;
        }

        state.state = 'ANIMATING';
        state.activePawnId = pawnId;
        state.lastMoveCaptured = false;
        state.lastEventText = fromBase
            ? `${PLAYERS[pawn.player].name} mengeluarkan pion dari markas!`
            : `${PLAYERS[pawn.player].name} memajukan pion ${state.diceVal} langkah.`;

        return { ok: true, pawn };
    }

    function resolvePostMove(state) {
        if (!state || state.isGameOver) return { gameOver: true };
        const pawn = state.pawns.find(p => p.player === state.currentTurn && p.id === state.activePawnId);
        if (!pawn) {
            advanceTurn(state);
            return { captured: false, quizType: null, gameOver: false };
        }

        let captured = false;
        if (pawn.dist >= 0 && pawn.dist <= MAX_PUBLIC_DIST) {
            const gIdx = getGlobalTileIndex(pawn.player, pawn.dist);
            if (!isSafeGlobalTile(gIdx)) {
                const enemies = state.pawns.filter(p2 => {
                    if (p2.player === pawn.player || p2.dist < 0 || p2.dist > MAX_PUBLIC_DIST) return false;
                    return getGlobalTileIndex(p2.player, p2.dist) === gIdx;
                });
                if (enemies.length > 0) {
                    enemies.forEach(ep => { ep.dist = -1; });
                    captured = true;
                    state.lastMoveCaptured = true;
                    state.lastEventText = `${PLAYERS[pawn.player].name} memakan ${enemies.length} pion lawan! Bonus giliran!`;
                }
            }
        }

        const finishRes = checkAndRecordFinish(state, state.currentTurn);
        if (finishRes.gameOver) {
            state.lastEventText = `${PLAYERS[state.currentTurn].name} menyelesaikan semua pion! Permainan berakhir.`;
            return { captured, quizType: null, ...finishRes };
        }

        let quizType = null;
        if (state.mode === 'quiz' && !finishRes.playerFinished) {
            if (pawn.dist >= 0 && pawn.dist <= MAX_PUBLIC_DIST) {
                const gIdx = getGlobalTileIndex(pawn.player, pawn.dist);
                if (STAR_INDICES.includes(gIdx)) {
                    quizType = 'bintang';
                }
            } else if (pawn.dist >= HOME_START_DIST && pawn.dist < FINISH_DIST) {
                const stepInHome = pawn.dist - HOME_START_DIST; // 0..4 => row 4..0
                if (stepInHome === 0 || stepInHome === 2) {
                    quizType = 'tanya';
                } else if (stepInHome === 4) {
                    quizType = 'tanya_akhir';
                }
            }
        }

        return { captured, quizType, ...finishRes };
    }

    function pickRandomQuiz(quizType) {
        const pool = quizType === 'bintang' ? QUIZ_BINTANG : QUIZ_TANYA;
        return pool[Math.floor(Math.random() * pool.length)];
    }

    function sanitizeQuiz(quiz) {
        if (!quiz) return null;
        if (quiz.type === 'match') {
            return {
                type: 'match',
                q: quiz.q,
                pairs: quiz.pairs.map(p => ({ left: p.left })),
                options: [...quiz.options]
            };
        }
        return {
            type: 'mcq',
            q: quiz.q,
            options: [...quiz.options]
        };
    }

    function gradeQuizSubmission(quiz, submission) {
        if (!quiz || !submission) return false;
        if (quiz.type === 'match') {
            if (!Array.isArray(submission.selectedPairs) || submission.selectedPairs.length !== quiz.pairs.length) {
                return false;
            }
            return quiz.pairs.every((pair, idx) => submission.selectedPairs[idx] === pair.answer);
        }
        return submission.selectedIndex === quiz.answer;
    }

    function applyQuizResult(state, isCorrect) {
        if (!state || state.isGameOver || state.state !== 'QUIZ') {
            return { ok: false };
        }
        const pawn = state.pawns.find(p => p.player === state.currentTurn && p.id === state.activePawnId);
        const qType = state.currentQuizType;
        if (pawn) {
            if (isCorrect) {
                if (qType === 'bintang' || qType === 'tanya') {
                    pawn.dist = Math.min(FINISH_DIST, pawn.dist + 3);
                }
                // tanya_akhir benar => tetap di tempat
            } else {
                pawn.dist = Math.max(0, pawn.dist - 3);
            }
        }

        state.currentQuiz = null;
        state.currentQuizType = null;
        state.state = 'ANIMATING';
        state.lastEventText = isCorrect
            ? `Jawaban benar! ${qType === 'tanya_akhir' ? 'Pion aman di posisi.' : 'Pion maju +3 langkah!'}`
            : `Jawaban kurang tepat! Pion mundur -3 langkah.`;

        const finishRes = checkAndRecordFinish(state, state.currentTurn);
        return { ok: true, isCorrect, ...finishRes };
    }

    function finalizeTurnAfterAction(state, playerJustFinished) {
        if (!state || state.isGameOver) return;
        if (playerJustFinished || (!state.lastMoveCaptured && state.diceVal !== 6)) {
            advanceTurn(state);
        } else {
            state.lastMoveCaptured = false;
            state.activePawnId = null;
            state.state = 'ROLL';
            state.lastEventText = `${PLAYERS[state.currentTurn].name} mendapat giliran tambahan! Kocok dadu lagi.`;
        }
    }

    function chooseBotMove(state) {
        const movableIds = getMovablePawnIds(state, state.currentTurn, state.diceVal);
        if (movableIds.length === 0) return null;
        if (movableIds.length === 1) return movableIds[0];

        let bestId = movableIds[0];
        let bestScore = -Infinity;

        for (const id of movableIds) {
            const pawn = state.pawns.find(p => p.player === state.currentTurn && p.id === id);
            let score = 0;
            if (pawn.dist === -1) {
                score += 65; // Keluar dari markas
            } else {
                const nextDist = pawn.dist + state.diceVal;
                if (nextDist === FINISH_DIST) score += 120;
                if (nextDist >= HOME_START_DIST && pawn.dist < HOME_START_DIST) score += 85;
                if (nextDist <= MAX_PUBLIC_DIST) {
                    const gIdx = getGlobalTileIndex(pawn.player, nextDist);
                    if (isSafeGlobalTile(gIdx)) score += 35;
                    else {
                        const hitsEnemy = state.pawns.some(p2 =>
                            p2.player !== pawn.player && p2.dist >= 0 && p2.dist <= MAX_PUBLIC_DIST &&
                            getGlobalTileIndex(p2.player, p2.dist) === gIdx
                        );
                        if (hitsEnemy) score += 100;
                    }
                }
                score += pawn.dist * 0.4;
            }
            if (score > bestScore) {
                bestScore = score;
                bestId = id;
            }
        }
        return bestId;
    }

    function chooseBotQuizSubmission(quiz) {
        const wantCorrect = Math.random() < 0.7;
        if (quiz.type === 'match') {
            if (wantCorrect) {
                return { selectedPairs: quiz.pairs.map(p => p.answer) };
            }
            return { selectedPairs: quiz.pairs.map(() => quiz.options[0]) };
        }
        if (wantCorrect) {
            return { selectedIndex: quiz.answer };
        }
        const wrongOpts = quiz.options.map((_, i) => i).filter(i => i !== quiz.answer);
        const pick = wrongOpts[Math.floor(Math.random() * wrongOpts.length)] ?? 0;
        return { selectedIndex: pick };
    }

    return {
        PLAYERS,
        TRACK_LENGTH,
        START_INDICES,
        STAR_INDICES,
        MAX_PUBLIC_DIST,
        HOME_START_DIST,
        FINISH_DIST,
        QUIZ_TANYA,
        QUIZ_BINTANG,
        normalizeActivePlayers,
        createInitialGameState,
        getGlobalTileIndex,
        isSafeGlobalTile,
        canPawnMove,
        getMovablePawnIds,
        getNextActiveTurn,
        advanceTurn,
        checkAndRecordFinish,
        applyRollDice,
        finishNoMoveDelay,
        applyPawnMove,
        resolvePostMove,
        pickRandomQuiz,
        sanitizeQuiz,
        gradeQuizSubmission,
        applyQuizResult,
        finalizeTurnAfterAction,
        chooseBotMove,
        chooseBotQuizSubmission
    };
}));
