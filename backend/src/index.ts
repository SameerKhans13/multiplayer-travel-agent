import { Hono } from 'hono';
import { createBunWebSocket } from 'hono/bun';
import { createRoom, rooms, logDebug, User, Message, saveRoomsToFile, loadRoomsFromFile, ItineraryItem, deleteConstraintFact } from './store';
import { runPagingLifecycle, getAgentResponse } from './memoryController';

// Restores state on boot
loadRoomsFromFile();

console.log("=== API KEY DIAGNOSTIC ===");
console.log("GEMINI_API_KEY env exists:", !!process.env.GEMINI_API_KEY);
if (process.env.GEMINI_API_KEY) {
  console.log("GEMINI_API_KEY value length:", process.env.GEMINI_API_KEY.length);
  console.log("GEMINI_API_KEY start:", process.env.GEMINI_API_KEY.substring(0, 5) + "...");
}
console.log("==========================");

const app = new Hono();

// WebSocket connection registry: roomId -> Set of active WebSockets
const roomSockets = new Map<string, Set<any>>();

const { upgradeWebSocket, websocket } = createBunWebSocket<any>();

/**
 * Currency Conversion Helper (The Currency Agent logic)
 * Standardizes different currencies into Indian Rupees (INR ₹) for live progress meter.
 */
export function recalculateBudget(room: any) {
  let total = 0;
  for (const item of room.itinerary) {
    if (!item.cost) continue;
    
    const cleanStr = item.cost.replace(/,/g, '');
    const numMatch = cleanStr.match(/\d+/);
    if (numMatch) {
      const value = parseInt(numMatch[0], 10);
      let inrValue = value;
      
      if (item.cost.includes('¥') || item.cost.toLowerCase().includes('yen') || item.cost.toLowerCase().includes('jpy')) {
        inrValue = Math.round(value * 0.55); // JPY to INR
      } else if (item.cost.includes('$') || item.cost.toLowerCase().includes('usd') || item.cost.toLowerCase().includes('dollar')) {
        inrValue = Math.round(value * 83.5); // USD to INR
      } else if (item.cost.includes('€') || item.cost.toLowerCase().includes('eur') || item.cost.toLowerCase().includes('euro')) {
        inrValue = Math.round(value * 90.0); // EUR to INR
      }
      
      item.costValue = inrValue;
      total += inrValue;
    }
  }
  room.budgetUsed = total;
}

app.get(
  '/ws/:roomId',
  upgradeWebSocket((c) => {
    const roomId = c.req.param('roomId');
    const userId = c.req.query('userId') || `user-${Math.floor(Math.random() * 1000)}`;
    const userName = c.req.query('userName') || `Traveler-${userId.substring(5, 8)}`;
    const avatar = c.req.query('avatar') || '🎒';

    return {
      onOpen(event, ws) {
        console.log(`[WS] Connection opened. User: ${userName} (${userId}) Room: ${roomId}`);
        
        let room = rooms.get(roomId);
        if (!room) {
          room = createRoom(roomId);
        }

        // 1. Register user structure
        const newUser: User = {
          id: userId,
          name: userName,
          avatar: avatar,
        };
        room.users.set(userId, newUser);

        // 2. Clear interrogation state on clean join if empty
        if (room.users.size === 1) {
          room.activeInterrogation = null;
        }

        // 3. Register client WebSocket
        if (!roomSockets.has(roomId)) {
          roomSockets.set(roomId, new Set());
        }
        roomSockets.get(roomId)!.add(ws);

        logDebug(room, 'DESK_UPDATE', `User ${userName} joined room ${roomId}`);

        // 4. Send initial full room state to the newly joined user
        const statePayload = {
          type: 'init',
          users: Array.from(room.users.values()),
          activeDesk: room.activeDesk,
          longTermSummaries: room.longTermSummaries,
          itinerary: room.itinerary,
          budgetLimit: room.budgetLimit,
          budgetUsed: room.budgetUsed,
          debugLog: room.debugLog,
          activeInterrogation: room.activeInterrogation,
          constraintFacts: room.constraintFacts,
          userId,
        };
        ws.send(JSON.stringify(statePayload));

        // 5. Broadcast user list updates to all users in the room
        broadcastToRoom(roomId, {
          type: 'presence',
          users: Array.from(room.users.values()),
          debugLog: room.debugLog,
        });
      },

      async onMessage(event, ws) {
        const rawData = event.data;
        if (typeof rawData !== 'string') return;

        try {
          const payload = JSON.parse(rawData);
          const room = rooms.get(roomId);
          if (!room) return;

          // ----------------------------------------------------
          // EVENT TYPE: message (Standard chat query)
          // ----------------------------------------------------
          if (payload.type === 'message') {
            const userMsg: Message = {
              id: `msg-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
              userId,
              userName,
              text: payload.text,
              timestamp: Date.now(),
            };

            // Push to short-term Active Desk
            room.activeDesk.push(userMsg);
            logDebug(room, 'DESK_UPDATE', `${userName}: "${payload.text}"`);

            // Broadcast the immediate user message & state update
            broadcastToRoom(roomId, {
              type: 'message',
              message: userMsg,
              activeDesk: room.activeDesk,
              debugLog: room.debugLog,
            });

            // 1. Execute PAGING lifecycle asynchronously (flush old if full)
            await runPagingLifecycle(room);

            // Broadcast state again if paging updated anything
            broadcastToRoom(roomId, {
              type: 'sync',
              activeDesk: room.activeDesk,
              longTermSummaries: room.longTermSummaries,
              debugLog: room.debugLog,
              itinerary: room.itinerary,
              budgetLimit: room.budgetLimit,
              budgetUsed: room.budgetUsed,
              activeInterrogation: room.activeInterrogation,
              constraintFacts: room.constraintFacts,
            });

            // 2. Trigger the AI Travel Agent Response sequentially to avoid concurrent write race conditions
            triggerAgentRun(roomId, payload.text);
          }

          // ----------------------------------------------------
          // EVENT TYPE: resolve_interrogation (Clear fault ambiguity)
          // ----------------------------------------------------
          else if (payload.type === 'resolve_interrogation') {
            const userMsg: Message = {
              id: `msg-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
              userId,
              userName,
              text: payload.text,
              timestamp: Date.now(),
            };

            // Push the user selection text directly to activeDesk
            room.activeDesk.push(userMsg);
            logDebug(room, 'DESK_UPDATE', `${userName} resolved memory choice: "${payload.text}"`);

            // Clear active interrogation from state
            room.activeInterrogation = null;

            // Broadcast immediate selection message and clear activeInterrogation state
            broadcastToRoom(roomId, {
              type: 'message',
              message: userMsg,
              activeDesk: room.activeDesk,
              activeInterrogation: null,
              debugLog: room.debugLog,
            });

            // Trigger paging check
            await runPagingLifecycle(room);

            // Broadcast sync
            broadcastToRoom(roomId, {
              type: 'sync',
              activeDesk: room.activeDesk,
              longTermSummaries: room.longTermSummaries,
              debugLog: room.debugLog,
              itinerary: room.itinerary,
              activeInterrogation: null,
              constraintFacts: room.constraintFacts,
            });

            // Trigger AI Agent run, bypassing the classifier and forcing retrieval of payload.pageId!
            triggerAgentRun(roomId, payload.text, payload.pageId);
          }

          // ----------------------------------------------------
          // EVENT TYPE: presence_update (Mouse cursor & page focus tracking)
          // ----------------------------------------------------
          else if (payload.type === 'presence_update') {
            const user = room.users.get(userId);
            if (user) {
              user.cursor = payload.cursor;
              user.viewingDayIndex = payload.viewingDayIndex;
              user.isTyping = payload.isTyping;
              
              // Direct broadcast presence states
              broadcastToRoom(roomId, {
                type: 'presence',
                users: Array.from(room.users.values()),
              });
            }
          }

          // ----------------------------------------------------
          // EVENT TYPE: reorder_itinerary (Drag-and-Drop update)
          // ----------------------------------------------------
          else if (payload.type === 'reorder_itinerary') {
            room.itinerary = payload.itinerary;
            recalculateBudget(room);
            saveRoomsToFile();
            logDebug(room, 'DESK_UPDATE', `User ${userName} reordered the itinerary board.`);
            
            broadcastToRoom(roomId, {
              type: 'sync',
              itinerary: room.itinerary,
              budgetUsed: room.budgetUsed,
              debugLog: room.debugLog,
            });
          }

          // ----------------------------------------------------
          // EVENT TYPE: vote_item (👍/👎 item voting)
          // ----------------------------------------------------
          else if (payload.type === 'vote_item') {
            const item = room.itinerary.find(i => i.id === payload.itemId);
            if (item) {
              if (!item.votes) item.votes = {};
              if (payload.vote === null) {
                delete item.votes[userId];
              } else {
                item.votes[userId] = payload.vote;
              }
              saveRoomsToFile();
              
              broadcastToRoom(roomId, {
                type: 'sync',
                itinerary: room.itinerary,
              });
            }
          }

          // ----------------------------------------------------
          // EVENT TYPE: add_comment (Comment feedback)
          // ----------------------------------------------------
          else if (payload.type === 'add_comment') {
            const item = room.itinerary.find(i => i.id === payload.itemId);
            if (item) {
              if (!item.comments) item.comments = [];
              item.comments.push({
                userId,
                userName,
                text: payload.text,
                timestamp: Date.now()
              });
              saveRoomsToFile();

              broadcastToRoom(roomId, {
                type: 'sync',
                itinerary: room.itinerary,
              });
            }
          }

          // ----------------------------------------------------
          // EVENT TYPE: update_checklist (Toggle checklists in Visa/Packing)
          // ----------------------------------------------------
          else if (payload.type === 'update_checklist') {
            const item = room.itinerary.find(i => i.id === payload.itemId);
            if (item && item.checklistItems) {
              const checklistItem = item.checklistItems.find(c => c.id === payload.checklistItemId);
              if (checklistItem) {
                checklistItem.checked = payload.checked;
                saveRoomsToFile();

                broadcastToRoom(roomId, {
                  type: 'sync',
                  itinerary: room.itinerary,
                });
              }
            }
          }

          // ----------------------------------------------------
          // EVENT TYPE: update_budget_limit (Change Cap limit)
          // ----------------------------------------------------
          else if (payload.type === 'update_budget_limit') {
            const rawLimit = Number(payload.budgetLimit);
            const sanitizedLimit = isNaN(rawLimit) ? 200000 : Math.max(0, Math.min(10000000, rawLimit));
            room.budgetLimit = sanitizedLimit;
            saveRoomsToFile();

            broadcastToRoom(roomId, {
              type: 'sync',
              budgetLimit: room.budgetLimit,
            });
          }

          // ----------------------------------------------------
          // EVENT TYPE: delete_constraint (Manual fact override)
          // ----------------------------------------------------
          else if (payload.type === 'delete_constraint') {
            deleteConstraintFact(room, payload.factId);
            logDebug(room, 'DESK_UPDATE', `User ${userName} manually removed invariant constraint.`);
            
            broadcastToRoom(roomId, {
              type: 'sync',
              constraintFacts: room.constraintFacts,
              debugLog: room.debugLog,
            });
          }

        } catch (err) {
          console.error("Error parsing message payload:", err);
        }
      },

      onClose(event, ws) {
        const room = rooms.get(roomId);
        if (room) {
          room.users.delete(userId);
        }

        const sockets = roomSockets.get(roomId);
        if (sockets) {
          sockets.delete(ws);
          if (sockets.size === 0) {
            roomSockets.delete(roomId);
          }
        }
      },
    };
  })
);

/**
 * Utility to broadcast message to all active clients in a room
 */
function broadcastToRoom(roomId: string, data: any) {
  const sockets = roomSockets.get(roomId);
  if (!sockets) return;

  const payload = JSON.stringify(data);
  for (const socket of sockets) {
    try {
      socket.send(payload);
    } catch (err) {
      console.error("Failed to send message to client socket:", err);
    }
  }
}

/**
 * Sequential FIFO Execution Queue for Agent Runs per Room.
 * Guarantees that concurrent multiplayer inputs are processed sequentially
 * in the order they arrived, avoiding concurrent write race conditions.
 */
async function triggerAgentRun(roomId: string, userQuery: string, bypassPageId?: string) {
  const room = rooms.get(roomId);
  if (!room) return;

  if (!room.agentRunQueue) {
    room.agentRunQueue = [];
  }

  // Push incoming query into the queue if the agent is actively processing
  if (userQuery) {
    if (room.isAgentThinking) {
      room.agentRunQueue.push(userQuery);
      logDebug(room, 'DESK_UPDATE', `Agent is busy. Queuing query "${userQuery.substring(0, 30)}..." in FIFO queue.`);
      return;
    }
  }

  // Retrieve next query to run
  const activeQuery = userQuery || room.agentRunQueue.shift();
  if (!activeQuery) {
    room.isAgentThinking = false;
    broadcastToRoom(roomId, {
      type: 'agent_thinking',
      isThinking: false,
      debugLog: room.debugLog,
    });
    return;
  }

  room.isAgentThinking = true;
  logDebug(room, 'DESK_UPDATE', `Evaluating query: "${activeQuery.substring(0, 40)}..."`);
  broadcastToRoom(roomId, {
    type: 'agent_thinking',
    isThinking: true,
    debugLog: room.debugLog,
  });

  try {
    const agentResult = await getAgentResponse(room, activeQuery, bypassPageId);

    const agentMsg: Message = {
      id: `msg-agent-${Date.now()}`,
      userId: 'agent',
      userName: 'Gemini Agent',
      text: agentResult.reply,
      timestamp: Date.now(),
      isAgent: true,
    };

    room.activeDesk.push(agentMsg);
    room.itinerary = agentResult.itinerary;
    
    // Recalculate running budget totals
    recalculateBudget(room);
    
    logDebug(room, 'DESK_UPDATE', `Agent response generated.`);
    saveRoomsToFile();

    // Async background paging sweep
    runPagingLifecycle(room).catch(err => console.error("Async paging failed:", err));

    broadcastToRoom(roomId, {
      type: 'agent_response',
      message: agentMsg,
      activeDesk: room.activeDesk,
      longTermSummaries: room.longTermSummaries,
      itinerary: room.itinerary,
      budgetLimit: room.budgetLimit,
      budgetUsed: room.budgetUsed,
      debugLog: room.debugLog,
      activeInterrogation: room.activeInterrogation,
      constraintFacts: room.constraintFacts,
      isThinking: false,
    });
  } catch (err: any) {
    console.error("Agent run failed:", err);
    logDebug(room, 'DESK_UPDATE', `Agent error: ${err.message || err}`);
    broadcastToRoom(roomId, {
      type: 'agent_thinking',
      isThinking: false,
      debugLog: room.debugLog,
    });
  } finally {
    room.isAgentThinking = false;

    // Process next item in the FIFO queue if any remain
    if (room.agentRunQueue && room.agentRunQueue.length > 0) {
      logDebug(room, 'DESK_UPDATE', `Processing next query from multiplayer run queue.`);
      triggerAgentRun(roomId, '');
    } else {
      broadcastToRoom(roomId, {
        type: 'agent_thinking',
        isThinking: false,
        debugLog: room.debugLog,
      });
    }
  }
}

// HTTP Health Check / root route
app.get('/', (c) => {
  const stats = Array.from(rooms.values()).map(r => ({
    roomId: r.id,
    activeUsers: r.users.size,
    pagedMemories: r.pageStore.length,
    activeDeskMessages: r.activeDesk.length
  }));
  return c.json({
    status: 'online',
    version: '1.0.0',
    rooms: stats
  });
});

export default {
  port: 8080,
  fetch: app.fetch,
  websocket,
};
