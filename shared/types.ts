export type Role = 'faithful' | 'traitor';
export type Rng = () => number;

export interface Settings {
  /** null = automatic based on player count */
  traitors: number | null;
  /** null = automatic based on player count */
  endgameAt: number | null;
  /** short timers for testing */
  quick: boolean;
  /** banished players' roles stay hidden once the endgame starts */
  hideEndgameRoles: boolean;
  minPlayers: number;
}

export interface Player {
  id: string;
  name: string;
  token: string;
  bot: boolean;
  joinedAt: number;
  connected: boolean;
  alive: boolean;
  role: Role | null;
  shield: boolean;
  out: null | { how: 'murdered' | 'banished'; day: number };
  /** role as publicly revealed (banishment); null if not revealed */
  revealedRole: Role | null;
}

export interface Vote {
  voter: string;
  target: string | null;
}

export type FinalChoice = 'end' | 'banish';

interface PhaseBase {
  id: number;
  day: number;
  startedAt: number;
  deadline: number | null;
}

export type Phase = PhaseBase &
  (
    | { type: 'lobby' }
    | { type: 'roleReveal' }
    | { type: 'mission' }
    | { type: 'discussion' }
    | { type: 'vote'; candidates: string[]; runoff: boolean }
    | {
        type: 'voteReveal';
        votes: Vote[];
        tally: Record<string, number>;
        tied: string[];
        banished: string | null;
        runoff: boolean;
        randomPick: boolean;
        stepMs: number;
      }
    | { type: 'banishReveal'; playerId: string; role: Role | null }
    | { type: 'night' }
    | { type: 'breakfast'; arrivals: string[]; murdered: string | null; stepMs: number }
    | { type: 'finalVote' }
    | { type: 'finalVoteResult'; choices: { player: string; choice: FinalChoice }[]; unanimous: boolean }
    | { type: 'finalReveal'; order: { player: string; role: Role }[]; stepMs: number }
    | { type: 'over'; winner: 'traitors' | 'faithful'; winners: string[] }
  );

export type PhaseType = Phase['type'];

export type Input =
  | { kind: 'ready' }
  | { kind: 'vote'; target: string }
  | { kind: 'night'; target: string }
  | { kind: 'final'; choice: FinalChoice };

export interface ChatMessage {
  from: string;
  text: string;
  at: number;
}

export interface LogEntry {
  day: number;
  kind: 'banished' | 'murdered' | 'noMurder';
  player?: string;
}

export interface Suspicion {
  day: number;
  voter: string;
  target: string;
}

export interface GameState {
  code: string;
  settings: Settings;
  players: Record<string, Player>;
  /** player ids in join order */
  order: string[];
  phase: Phase;
  inputs: Record<string, Input>;
  endgame: boolean;
  traitorChat: ChatMessage[];
  log: LogEntry[];
  suspicions: Suspicion[];
  nextPhaseId: number;
}

// ---------- what a single phone is allowed to see ----------

export interface PublicPlayer {
  id: string;
  name: string;
  alive: boolean;
  connected: boolean;
  bot: boolean;
  out: Player['out'];
  revealedRole: Role | null;
}

export interface View {
  code: string;
  settings: Settings;
  phase: Phase;
  endgame: boolean;
  players: PublicPlayer[];
  /** ids of players who have submitted an input this phase */
  submitted: string[];
  log: LogEntry[];
  me: null | {
    id: string;
    name: string;
    role: Role | null;
    alive: boolean;
    shield: boolean;
    input: Input | null;
  };
  /** only present for Traitors */
  traitor?: {
    team: string[];
    picks: Record<string, string>;
    chat: ChatMessage[];
  };
  /** only present when the game is over */
  suspicions?: Suspicion[];
}
