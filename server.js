const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static('public'));

const QUIZ_TANYA = [
    { type: 'mcq', q: "Diketahui himpunan A = {1, 2, 3} dan B = {2,4,6}. Relasi dari A ke B adalah 'setengah dari'. Pasangan berurutan yang tepat adalah ....", options: ["{(2, 1), (4, 2), (6, 3)}", "{(1, 2), (2, 4), (3, 6)}", "{(1, 4), (2, 6), (3, 2)}", "{(1, 1), (2, 2), (3, 3)}"], answer: 1 },
    { type: 'mcq', q: "Diketahui A = {1, 2, 3} dan B = {a, b, c}. Manakah yang merupakan fungsi dari A ke B?", options: ["{(1, a), (2, b)}", "{(1, a), (1, b), (2, c), (3, a)}", "{(1, a), (2, b), (3, c)}", "{(1, a), (2, b), (2, c), (3, a)}"], answer: 2 },
    { type: 'mcq', q: "Diketahui  A = {1,2,3,4} dan B = {1,4,9,16,25}. Relasi dari A ke B adalah 'kuadrat dari'. Himpunan pasangan berurutan yang benar adalah ....", options: ["{(1, 1), (4, 2), (9, 3), (16, 4)}", "{(1, 1), (2, 4), (3, 9), (4, 16)}", "{(1, 1), (2, 4), (3, 9), (4, 16), (5, 25)}", "{(1, 2), (2, 3), (3, 4), (4, 5)}"], answer: 1 },
    { type: 'mcq', q: "Diketahui A = {1, 2, 3, 4} dan B = {2, 3, 4, 5, 6}. Relasi dari A ke B adalah 'kurang dari'. Banyak pasangan berurutan dalam relasi tersebut adalah ....", options: ["4", "6", "14", "10"], answer: 2 },
    { type: 'mcq', q: "Diketahui fungsi f : A → B, dengan A = {1, 2, 3}, B = {2, 4, 6, 8}, dan f(x) = 2x. Range fungsi tersebut adalah ....", options: ["{1, 2, 3}", "{2, 4, 6}", "{2, 4, 6, 8}", "{4, 6, 8}"], answer: 1 },
    { type: 'mcq', q: "Diketahui fungsi f(x) = x2 dengan domain A = {-2, -1, 0, 1, 2}. Range fungsi tersebut adalah ....", options: ["{-4, -1, 0, 1, 4}", "{-2, -1, 0, 1, 2}", "{0, 1, 2, 4}", "{0, 1, 4}"], answer: 3 },
    { type: 'mcq', q: "Diketahui fungsi f(x) = 3x+1. Jika f (a) = 16, nilai a adalah ....", options: ["3", "4", "5", "6"], answer: 2 },
    { type: 'mcq', q: "Diketahui fungsi f(x) = 2x + 3 dengan domain A = {1, 2, 3, 4}. Jika kodomainnya B = {3, 5, 7, 9, 11}, pernyataan yang benar adalah…", options: ["Range = {3, 5, 7, 9}, dan 11 bukan range.", "Range = {3, 5, 7, 9, 11}", "Range = {2, 4, 6, 8}.", "Range ={5, 7, 9, 11}."], answer: 3 }
];

const QUIZ_BINTANG = [
    { type: 'match', q: "Tantangan Pasangan: Hewan & Makanannya", pairs: [{ left: "Sapi", answer: "Rumput" }, { left: "Ayam", answer: "Biji-bijian" }, { left: "Kelinci", answer: "Wortel" }], options: ["Rumput", "Biji-bijian", "Wortel"] },
    { type: 'match', q: "Tantangan Pasangan: Kendaraan & Roda", pairs: [{ left: "Sepeda", answer: "2 roda" }, { left: "Mobil", answer: "4 roda" }, { left: "Motor", answer: "2 roda" }], options: ["2 roda", "3 roda", "4 roda"] },
    { type: 'match', q: "Tantangan Pasangan: Benda & Bentuknya", pairs: [{ left: "Koin", answer: "Lingkaran" }, { left: "Papan tulis", answer: "Persegi panjang" }, { left: "Buku", answer: "Persegi panjang" }], options: ["Lingkaran", "Persegi panjang", "Persegi"] },
    { type: 'match', q: "Tantangan Pasangan: Kendaraan & Tempat", pairs: [{ left: "Mobil", answer: "Jalan raya" }, { left: "Pesawat", answer: "Udara" }, { left: "Kapal", answer: "Laut" }], options: ["Jalan raya", "Udara", "Laut"] },
    { type: 'match', q: "Tantangan Pasangan: Alat & Kegunaannya", pairs: [{ left: "Kompor", answer: "Memasak" }, { left: "Kipas angin", answer: "Menyejukkan" }, { left: "Lampu", answer: "Menerangi" }], options: ["Memasak", "Menyejukkan", "Menerangi"] }
];

let rooms = {};

function createInitialState() {
    let pawns = [];
    for (let p = 0; p < 5; p++) {
        for (let i = 0; i < 4; i++) { pawns.push({ player: p, id: i, dist: -1 }); }
    }
    return { pawns, currentTurn: 0, diceVal: 1, state: 'ROLL', rankings: [], activePawnId: null, isGameOver: false, currentQuiz: null, currentQuizType: null };
}

const startIndices = [8, 21, 34, 47, 60];

io.on('connection', (socket) => {
    socket.on('join_room', (roomId) => {
        socket.join(roomId);
        if (!rooms[roomId]) rooms[roomId] = createInitialState();
        socket.emit('init_state', rooms[roomId]);
    });

    socket.on('restart_game', ({ roomId }) => {
        if (rooms[roomId]) {
            rooms[roomId] = createInitialState();
            io.to(roomId).emit('update_game', rooms[roomId]);
        }
    });

    socket.on('roll_dice', ({ roomId }) => {
        let room = rooms[roomId];
        if (!room || room.state !== 'ROLL' || room.isGameOver) return;

        room.diceVal = Math.floor(Math.random() * 6) + 1;
        
        let canAnyMove = room.pawns.some(p => {
            if (p.player !== room.currentTurn) return false;
            if (p.dist >= 69) return false; 
            if (p.dist === -1) return room.diceVal === 6;
            if (p.dist + room.diceVal > 69) return false; 
            return true;
        });

        if (!canAnyMove) {
            room.state = 'ANIMATING';
            io.to(roomId).emit('update_game', room);
            setTimeout(() => {
                room.state = 'ROLL';
                if (room.diceVal !== 6) {
                    do { room.currentTurn = (room.currentTurn + 1) % 5; } while (room.rankings.includes(room.currentTurn));
                }
                io.to(roomId).emit('update_game', room);
            }, 1000);
        } else {
            room.state = 'WAIT_MOVE';
            io.to(roomId).emit('update_game', room);
        }
    });

    socket.on('move_pawn', ({ roomId, pawnIndex }) => {
        let room = rooms[roomId];
        if (!room || room.state !== 'WAIT_MOVE' || room.isGameOver) return;

        let pawn = room.pawns.find(p => p.player === room.currentTurn && p.id === pawnIndex);
        if (!pawn) return;

        if (pawn.dist === -1) {
            if (room.diceVal === 6) pawn.dist = 0;
        } else {
            pawn.dist += room.diceVal;
            if (pawn.dist > 69) pawn.dist = 69; 
        }

        room.state = 'ANIMATING';
        room.activePawnId = pawnIndex;
        io.to(roomId).emit('update_game', room);

        setTimeout(() => {
            let captured = false;
            if (pawn.dist >= 0 && pawn.dist <= 62) {
                let gIdx = (startIndices[pawn.player] + pawn.dist) % 65;
                let isSafe = startIndices.includes(gIdx);
                
                if (!isSafe) {
                    let enemyPawnsOnTile = room.pawns.filter(p2 => {
                        if (pawn.player === p2.player || p2.dist < 0 || p2.dist > 62) return false;
                        let gIdx2 = (startIndices[p2.player] + p2.dist) % 65;
                        return gIdx === gIdx2;
                    });

                    if (enemyPawnsOnTile.length > 0) {
                        let targetPawn = enemyPawnsOnTile[0]; 
                        targetPawn.dist = -1;                
                        captured = true;
                    }
                }
            }

            let finishedCount = room.pawns.filter(p => p.player === room.currentTurn && p.dist >= 69).length; 
            if (finishedCount === 4 && !room.rankings.includes(room.currentTurn)) {
                room.rankings.push(room.currentTurn);
                if (room.rankings.length >= 4) {
                    room.isGameOver = true;
                    io.to(roomId).emit('game_over', { rankings: room.rankings });
                    return;
                }
            }

            if (captured) io.to(roomId).emit('update_game', room);

            let quizType = null;
            if (pawn.dist >= 0 && pawn.dist <= 62) {
                let gIdx = (startIndices[pawn.player] + pawn.dist) % 65;
                let isStar = (gIdx % 13 === 3); 
                if (isStar && !startIndices.includes(gIdx)) quizType = 'bintang';
            } else if (pawn.dist >= 63 && pawn.dist < 69) {
                let stepInHome = pawn.dist - 63;
                
                // TEPAT DI STEPINHOME 1, 3, DAN 5 (SESUAI DENGAN POSISI TANDA TANYA VISUAL)
                if (stepInHome === 1 || stepInHome === 3) {
                    quizType = 'tanya'; // Kuis Tanda Tanya Biasa (Benar +3, Salah -3)
                } else if (stepInHome === 5) {
                    quizType = 'tanya_akhir'; // Petak 68 / Tanda Tanya Terakhir (Benar Tetap Diam, Salah -3)
                }
            }

            setTimeout(() => {
                if (quizType) {
                    let randomQuiz = (quizType === 'bintang') 
                        ? QUIZ_BINTANG[Math.floor(Math.random() * QUIZ_BINTANG.length)]
                        : QUIZ_TANYA[Math.floor(Math.random() * QUIZ_TANYA.length)];
                    
                    room.state = 'QUIZ';
                    room.currentQuiz = randomQuiz;
                    room.currentQuizType = quizType; 
                    
                    io.to(roomId).emit('update_game', room);
                    io.to(roomId).emit('trigger_mcq', { quiz: randomQuiz, quizType: quizType });
                } else {
                    room.state = 'ROLL';
                    if (!captured && room.diceVal !== 6) {
                        do { room.currentTurn = (room.currentTurn + 1) % 5; } while (room.rankings.includes(room.currentTurn));
                    }
                    io.to(roomId).emit('update_game', room);
                }
            }, captured ? 1000 : 300);

        }, 1200);
    });

    socket.on('answer_mcq', ({ roomId, correct }) => {
        let room = rooms[roomId]; 
        if (!room || room.isGameOver || room.state !== 'QUIZ') return;

        let pawn = room.pawns.find(p => p.player === room.currentTurn && p.id === room.activePawnId);
        if (pawn) {
            if (correct) {
                if (room.currentQuizType === 'bintang' || room.currentQuizType === 'tanya') {
                    pawn.dist += 3;
                    if (pawn.dist > 69) pawn.dist = 69;
                } else if (room.currentQuizType === 'tanya_akhir') {
                    pawn.dist += 0; // Benar di petak tanda tanya terakhir tetap diam
                }
            } else {
                pawn.dist -= 3;
                if (pawn.dist < 0) pawn.dist = 0;
            }
        }

        room.state = 'ANIMATING';
        room.currentQuiz = null;
        room.currentQuizType = null;
        io.to(roomId).emit('update_game', room);

        setTimeout(() => {
            room.state = 'ROLL';
            if (room.diceVal !== 6) {
                do { room.currentTurn = (room.currentTurn + 1) % 5; } while (room.rankings.includes(room.currentTurn) && room.rankings.length < 4);
            }
            io.to(roomId).emit('update_game', room);
        }, 1500);
    });
});

server.listen(3000, () => {
    console.log('Server Ludo berjalan di http://localhost:3000');
});