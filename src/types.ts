export interface PlayerMeta {
    id: number;
    name: string;
    color: string;
    hex: string;
    light: string;
}

export interface PawnState {
    player: number;
    id: number;
    dist: number;
}

export interface QuizOption {
    type: 'mcq' | 'match';
    q: string;
    options: string[];
    answer?: number;
    pairs?: Array<{ left: string; answer?: string }>;
}

export interface GameState {
    mode: string;
    activePlayers: number[];
    pawns: PawnState[];
    currentTurn: number;
    diceVal: number;
    consecutiveSixes: number;
    state: string;
    rankings: number[];
    activePawnId: number | null;
    lastMoveCaptured: boolean;
    lastEventText: string;
    isGameOver: boolean;
    currentQuiz: QuizOption | null;
    currentQuizType: string | null;
}
