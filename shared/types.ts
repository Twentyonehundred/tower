export type Role = 'faithful' | 'traitor';
export type Rng = () => number;

export interface Settings {
  /** null = automatic based on player count */
  traitors: number | null;
  /** null = automatic based on player count */
  endgameAt: number | null;
  /** faster bots and animations, shorter Hold the Line, for testing */
  quick: boolean;
  /** banished players' roles stay hidden once the endgame starts */
  hideEndgameRoles: boolean;
  minPlayers: number;
  /** which missions can come up */
  missions: MissionType[];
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
  target: string;
}

export type FinalChoice = 'end' | 'banish';
export type MissionType = 'envelopes' | 'vault' | 'balloon' | 'quiz';

export interface QuizQuestion {
  q: string;
  options: string[];
  /** index into options */
  answer: number;
}

// ---------- missions: the public part lives in the phase ----------

export type MissionPublic =
  | {
      type: 'envelopes';
      step: 'team' | 'envelopes';
      leader: string;
      teamSize: number;
      team: string[];
    }
  | {
      type: 'vault';
      length: number;
      keyholder: string;
      maxAttempts: number;
      attempts: { code: number[]; correct: boolean[] }[];
    }
  | {
      type: 'balloon';
      /** turn order round the table */
      order: string[];
      /** index into order of whose turn it is */
      turn: number;
      pumps: number;
      /** pumps needed for the mission to count as a success */
      target: number;
      /** money per pump, banked when the group cashes in */
      pumpValue: number;
      maxPerTurn: number;
      log: { player: string; pumps: number }[];
      /** players currently voting to cash in (public) */
      cashVotes: string[];
    }
  | {
      type: 'quiz';
      index: number;
      total: number;
      question: { q: string; options: string[] };
      /** filled in once everyone has answered */
      revealed: null | {
        answers: Record<string, number>;
        majority: number | null;
        correct: number;
        groupCorrect: boolean;
        randomTieBreak: boolean;
      };
      score: number;
    };

/** Secret mission data that never goes to phones directly. */
export type MissionSecret =
  | { type: 'envelopes' }
  | { type: 'vault'; code: number[]; holders: string[][] }
  | { type: 'balloon'; burstAt: number; hints: Record<string, [number, number]>; burstBy: string | null }
  | { type: 'quiz'; questions: QuizQuestion[]; results: boolean[] };

export interface Objective {
  id: string;
  text: string;
}

// ---------- phases ----------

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
    | { type: 'missionBriefing'; mission: MissionType }
    | { type: 'mission'; mission: MissionPublic }
    | { type: 'missionResult'; mission: MissionType; success: boolean; shieldGiven: boolean; summary: string; potGain: number }
    | { type: 'discussion' }
    | { type: 'vote'; candidates: string[]; runoff: boolean }
    | {
        type: 'voteReveal';
        /** in speaking order; targets after the cursor are hidden from phones */
        votes: Vote[];
        abstained: string[];
        cursor: number;
        revealed: boolean;
        done: boolean;
        tally: Record<string, number>;
        tied: string[];
        banished: string | null;
        runoff: boolean;
        randomPick: boolean;
      }
    | { type: 'banishReveal'; playerId: string; role: Role | null; hidden: boolean; revealed: boolean }
    | { type: 'night' }
    | { type: 'breakfast'; arrivals: string[]; murdered: string | null; stepMs: number }
    | { type: 'finalVote' }
    | { type: 'finalVoteResult'; choices: { player: string; choice: FinalChoice }[]; unanimous: boolean }
    | { type: 'finalReveal'; order: { player: string; role: Role | null }[]; cursor: number; revealed: boolean; done: boolean }
    | { type: 'over'; winner: 'traitors' | 'faithful'; winners: string[] }
  );

export type PhaseType = Phase['type'];

export type Input =
  // stored per player for the current phase
  | { kind: 'ready' }
  | { kind: 'vote'; target: string }
  | { kind: 'night'; target: string; recruit?: boolean }
  | { kind: 'offer'; accept: boolean }
  | { kind: 'final'; choice: FinalChoice }
  | { kind: 'envelope'; choice: 'succeed' | 'sabotage' }
  | { kind: 'answer'; option: number }
  // controls that move things along
  | { kind: 'continue'; step?: string }
  | { kind: 'reveal'; step?: string }
  | { kind: 'next'; step?: string }
  | { kind: 'team'; ids: string[] }
  | { kind: 'vaultCode'; code: number[] }
  | { kind: 'pump'; count: number }
  | { kind: 'cash'; on: boolean }
  /** host only: move on from a step that's waiting for everyone to be ready */
  | { kind: 'advance'; step?: string };

export interface ChatMessage {
  from: string;
  text: string;
  at: number;
}

/** A private message between two players (to === from means a note to self). */
export interface Whisper {
  from: string;
  to: string;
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

export interface HistoryEntry {
  day: number;
  kind: 'vote' | 'mission';
  /** vote rounds */
  votes?: Vote[];
  banished?: string | null;
  runoff?: boolean;
  /** missions */
  mission?: MissionType;
  success?: boolean;
  summary?: string;
  objective?: string | null;
  objectiveAchieved?: boolean | null;
  potGain?: number;
}

export interface GameState {
  code: string;
  settings: Settings;
  players: Record<string, Player>;
  /** player ids in join order (treated as seating order) */
  order: string[];
  phase: Phase;
  inputs: Record<string, Input>;
  endgame: boolean;
  traitorChat: ChatMessage[];
  whispers: Whisper[];
  /** who has pressed to move on from the current step (needs a majority) */
  moveOn: { step: string; ids: string[] };
  /** Host mode: someone who runs the game instead of playing ("Claudia") */
  host: { id: string; name: string; connected: boolean } | null;
  log: LogEntry[];
  suspicions: Suspicion[];
  nextPhaseId: number;
  /** time of the last change, used for bot pacing */
  lastChange: number;
  missionDeck: MissionType[];
  lastMission: MissionType | null;
  usedQuestions: number[];
  missionSecret: MissionSecret | null;
  objective: Objective | null;
  objectiveAchieved: boolean | null;
  /** the Traitors may recruit tonight instead of murdering (a Traitor was just banished) */
  canRecruit: boolean;
  /** what happened, for the end-of-game summary */
  history: HistoryEntry[];
  /** money won by the group so far; the winners take it at the end */
  pot: number;
  /** a secret offer to become a Traitor, made tonight */
  offer: null | { target: string; ultimatum: boolean; fromCastle: boolean; response: boolean | null };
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
  pot: number;
  phase: Phase;
  endgame: boolean;
  players: PublicPlayer[];
  /** ids of players who have submitted an input this phase / step */
  submitted: string[];
  log: LogEntry[];
  me: null | {
    id: string;
    name: string;
    role: Role | null;
    alive: boolean;
    shield: boolean;
    input: Input | null;
    /** mission details only this player gets */
    vaultDigits?: { position: number; digit: number; fake?: number }[];
    /** Balloon: Faithful get a range; Traitors get the exact burst point (lo === hi) */
    balloonHint?: [number, number];
    /** a secret offer to join the Traitors, if one has been made to me tonight */
    offer?: { ultimatum: boolean; fromCastle: boolean; response: boolean | null };
  };
  /** only present for Traitors */
  traitor?: {
    team: string[];
    picks: Record<string, string>;
    chat: ChatMessage[];
    objective: (Objective & { achieved: boolean | null }) | null;
    quizAnswer?: number;
    canRecruit?: boolean;
    offer?: { target: string; ultimatum: boolean; response: boolean | null };
  };
  /** private messages to or from me */
  whispers?: Whisper[];
  /** who has pressed to move on from this step, and how many are needed */
  moveOn: { ids: string[]; needed: number };
  host: { id: string; name: string; connected: boolean } | null;
  /** only for the host */
  hostView?: {
    roles: Record<string, Role | null>;
    objective: string | null;
  };
  /** only present when the game is over */
  suspicions?: Suspicion[];
  history?: HistoryEntry[];
}
