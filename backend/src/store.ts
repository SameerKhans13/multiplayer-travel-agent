import * as fs from 'fs';
import * as path from 'path';

export interface User {
  id: string;
  name: string;
  avatar: string;
  cursor?: { x: number; y: number }; // Live cursor coordinates
  viewingDayIndex?: number;          // Which day column the user is viewing
  isTyping?: boolean;                 // Typing indicator
}

export interface Message {
  id: string;
  userId: string;
  userName: string;
  text: string;
  timestamp: number;
  isAgent?: boolean;
}

export interface MemoryPage {
  id: string;
  messages: Message[];
  digest: string; // Compressive semantic summary of these messages
}

export interface ItineraryItem {
  id: string;
  day: number;
  title: string;
  description: string;
  time?: string;
  cost?: string; // Cost text (e.g. "¥5,000", "₹12,000")
  costValue?: number; // Calculated integer cost value for budgeting (e.g. 5000, 12000)
  agentType?: string; // flight, hotel, restaurant, visa, weather, packing, general, shopping, photo, safety, transport
  lat?: number;
  lng?: number;
  votes?: { [userId: string]: 'up' | 'down' }; // Inline reactions/voting
  comments?: Array<{ userId: string; userName: string; text: string; timestamp: number }>;
  rating?: string;
  distanceFromStation?: string;
  checklistItems?: Array<{ id: string; task: string; checked: boolean; assignedUser?: string }>;
  weather?: { temp: string; condition: string };
  safety?: string;
  photoOverlay?: boolean;
}

// ─────────────────────────────────────────────────────────────
// VMS 3.1 Memory Tier Implementations
// ─────────────────────────────────────────────────────────────

export type ConstraintType =
  | 'MONEY'               // budgets, prices, spending caps
  | 'DATES'                // check-in/out, flight times, locked dates
  | 'DIETARY_ALLERGIES'    // allergies, dietary restrictions
  | 'CONFIRMED_BOOKINGS';  // reservations/bookings actually made

export interface ConstraintFact {
  id: string;                 // unique key
  roomId: string;
  type: ConstraintType;

  /**
   * Normalized key used for supersession matching, e.g. "hotel_artemide_rate",
   * "traveler_2_dietary". Two facts with the same (type, subject) key are
   * treated as the same slot — the newer one supersedes the older one.
   * This is what makes the store reconcilable instead of append-only.
   */
  subject: string;

  value: string;               // e.g. "$150/night", "no shellfish", "June 12 checkin"
  rawSourceText?: string;       // original phrasing, for audit/debugging only

  sourceTurn: number;           // message index this was extracted from
  extractedAt: number;          // epoch ms
  extractedBy: 'model' | 'user_edit'; // user_edit = manually corrected via UI panel

  /**
   * If set, this fact is no longer active — points to the id of the fact
   * that replaced it. Superseded facts are RETAINED (never deleted) for
   * audit/undo, but excluded from the prompt-injected block.
   */
  supersededBy: string | null;
}

export interface L3Summary {
  id: string;
  pageId: string;         // corresponding L2 page this was compressed from
  text: string;           // one-sentence narrative digest
  epoch: number;          // which compaction epoch this belongs to (0 = not yet compacted)
  createdAt: number;
}

export interface MacroEpochSummary {
  id: string;
  epoch: number;
  text: string;            // meta-digest of N L3 summaries
  coversL3Ids: string[];   // which L3Summary ids were folded into this
  createdAt: number;
}

export type PageFaultResolution =
  | { kind: 'AUTO_RETRIEVE'; pageId: string; confidence: number }
  | { kind: 'INTERROGATE'; candidatePageIds: string[]; prompt: string }
  | { kind: 'NO_MATCH' }; // genuinely novel reference — nothing in history matches

export interface ActiveInterrogation {
  id: string;
  triggeredByTurn: number;
  candidatePageIds: string[];
  promptText: string;      // the clarifying question shown to the user
  createdAt: number;
}

// ─────────────────────────────────────────────────────────────
// Core Room Model
// ─────────────────────────────────────────────────────────────

export interface Room {
  id: string;
  users: Map<string, User>; // userId -> User
  
  // Virtual Memory Architecture
  activeDesk: Message[]; // uncompressed short-term window (max 6 messages)
  pageStore: MemoryPage[]; // archived pages
  longTermSummaries: string[]; // compressive digests (L3 Narrative history strings)
  
  // VMS 3.1 Extended Memory Tiers
  constraintFacts: ConstraintFact[];
  activeInterrogation: ActiveInterrogation | null;
  macroEpochs: MacroEpochSummary[];
  l3Summaries: L3Summary[];

  // Shared State
  itinerary: ItineraryItem[];
  budgetLimit: number; // default is ₹200000 (2L INR)
  budgetUsed: number;  // running recalculated budget
  
  // Concurrency lock for agent execution
  isAgentThinking?: boolean;
  pendingAgentRun?: boolean;
  agentRunQueue?: string[]; // Sequential queue for concurrent multiplayer agent edits
  
  // VMS Debug Log Info
  debugLog: Array<{
    timestamp: number;
    type: 'PAGING' | 'COMPRESSION' | 'PAGE_FAULT' | 'DESK_UPDATE';
    message: string;
  }>;
}

// Global In-Memory Map of Rooms
export const rooms = new Map<string, Room>();

const SAVE_FILE_PATH = path.join(__dirname, '../rooms.json');

let saveTimeout: any = null;

/**
 * Persist room states to a local JSON file asynchronously with write throttling
 */
export function saveRoomsToFile() {
  if (saveTimeout) {
    clearTimeout(saveTimeout);
  }

  saveTimeout = setTimeout(() => {
    try {
      const dataToSave = Array.from(rooms.values()).map(room => {
        const serializedRoom = {
          ...room,
          users: Array.from(room.users.entries())
        };
        // Strip temporary runtime locks from serialized backup
        delete serializedRoom.isAgentThinking;
        delete serializedRoom.pendingAgentRun;
        return serializedRoom;
      });

      fs.writeFile(SAVE_FILE_PATH, JSON.stringify(dataToSave, null, 2), 'utf-8', (err) => {
        if (err) {
          console.error('[Persistence] Asynchronous write to rooms.json failed:', err);
        }
      });
    } catch (err) {
      console.error('[Persistence] Serialization error:', err);
    }
  }, 250); // Throttle disk flushes to 250ms
}

/**
 * Load room states from a local JSON file upon server startup
 */
export function loadRoomsFromFile() {
  try {
    if (fs.existsSync(SAVE_FILE_PATH)) {
      const fileData = fs.readFileSync(SAVE_FILE_PATH, 'utf-8');
      const loadedRooms = JSON.parse(fileData);
      rooms.clear();
      for (const serializedRoom of loadedRooms) {
        const room: Room = {
          ...serializedRoom,
          users: new Map(serializedRoom.users),
          isAgentThinking: false, // Reset active agent thinking locks on reboot
          pendingAgentRun: false,
          agentRunQueue: [],
          constraintFacts: serializedRoom.constraintFacts || [],
          activeInterrogation: serializedRoom.activeInterrogation || null,
          macroEpochs: serializedRoom.macroEpochs || [],
          l3Summaries: serializedRoom.l3Summaries || []
        };
        rooms.set(room.id, room);
      }
      console.log(`[Persistence] Restored ${rooms.size} rooms successfully from rooms.json`);
    }
  } catch (err) {
    // If empty or corrupted, start clean
    console.warn('[Persistence] rooms.json not found or clean boot.');
  }
}

export function createRoom(roomId: string): Room {
  const room: Room = {
    id: roomId,
    users: new Map(),
    activeDesk: [],
    pageStore: [],
    longTermSummaries: [],
    constraintFacts: [],
    activeInterrogation: null,
    macroEpochs: [],
    l3Summaries: [],
    itinerary: [],
    budgetLimit: 200000, // INR ₹2,00,000 Cap
    budgetUsed: 0,
    isAgentThinking: false,
    pendingAgentRun: false,
    agentRunQueue: [],
    debugLog: [
      {
        timestamp: Date.now(),
        type: 'DESK_UPDATE',
        message: `Virtual Memory System initialized for room ${roomId}`
      }
    ]
  };
  rooms.set(roomId, room);
  saveRoomsToFile();
  return room;
}

export function logDebug(room: Room, type: 'PAGING' | 'COMPRESSION' | 'PAGE_FAULT' | 'DESK_UPDATE', message: string) {
  room.debugLog.unshift({
    timestamp: Date.now(),
    type,
    message
  });
  if (room.debugLog.length > 50) {
    room.debugLog.pop();
  }
  saveRoomsToFile();
}

// ─────────────────────────────────────────────────────────────
// Reconcilable Constraint Store Helpers
// ─────────────────────────────────────────────────────────────

/**
 * Insert a new constraint fact, automatically superseding any existing
 * active fact with the same (type, subject) key.
 */
export function addConstraintFact(
  room: Room,
  incoming: Omit<ConstraintFact, 'id' | 'supersededBy'>
): ConstraintFact {
  const newFact: ConstraintFact = {
    ...incoming,
    id: Math.random().toString(36).substring(2, 11), // safe client key
    supersededBy: null,
  };

  // Find any currently-active fact with the same subject slot and supersede it.
  const priorActive = room.constraintFacts.find(
    (f) => f.type === newFact.type && f.subject === newFact.subject && f.supersededBy === null
  );
  if (priorActive) {
    priorActive.supersededBy = newFact.id;
  }

  room.constraintFacts.push(newFact);
  saveRoomsToFile();
  return newFact;
}

/** Returns only the currently-active (non-superseded) facts, for prompt injection. */
export function getActiveConstraints(room: Room): ConstraintFact[] {
  return room.constraintFacts.filter((f) => f.supersededBy === null);
}

/** Renders the active constraints as the immutable system-prompt block. */
export function renderConstraintsBlock(room: Room): string {
  const active = getActiveConstraints(room);
  if (active.length === 0) return '';
  const lines = active.map((f) => `- [${f.type}] ${f.subject}: ${f.value}`);
  return `=== IMMUTABLE SYSTEM INVARIANT CONSTRAINTS ===\nThese rules are verified. Do not recommend activities violating these under any circumstances:\n${lines.join('\n')}\n================================================`;
}

/** Manually delete a constraint fact from the store. */
export function deleteConstraintFact(room: Room, id: string) {
  room.constraintFacts = room.constraintFacts.filter((f) => f.id !== id);
  saveRoomsToFile();
}
