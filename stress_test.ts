import { WebSocket } from 'ws';

// ─────────────────────────────────────────────────────────────
// VMS 3.1 Multiplayer Stress-Test Harness
// ─────────────────────────────────────────────────────────────

const BACKEND_WS_URL = 'ws://localhost:8080/ws/stress-test-room';
const NUM_CLIENTS = 20;
const TOTAL_MESSAGES_TARGET = 1000;
const MESSAGES_PER_CLIENT = Math.ceil(TOTAL_MESSAGES_TARGET / NUM_CLIENTS);

interface ClientStats {
  id: string;
  name: string;
  messagesSent: number;
  messagesReceived: number;
  errors: string[];
  latencies: number[];
}

const stats: ClientStats[] = [];
let activeConnections = 0;
let totalSent = 0;
let totalReceived = 0;
const startTimes = new Map<string, number>();

const TRIP_PROMPTS = [
  "Let's check flights to Tokyo from Delhi.",
  "Suggest a budget hotel near Shinjuku Station under ₹15,000.",
  "What is the weather like in Tokyo in October?",
  "Are there any vegetarian ramen spots near Tokyo Station?",
  "Let's add a photography tour of Akihabara at night.",
  "Can we budget around ₹50,000 for local transport and shopping?",
  "What are the visa requirements for Indian citizens visiting Japan?",
  "Add a visit to Sensō-ji Temple in Asakusa on Day 2.",
  "What is the safety level in Roppongi after midnight?",
  "Let's schedule a sushi-making workshop on Day 3.",
  "Is there a park or garden we can explore in the morning?",
  "Can we check out the Shibuya Crossing at sunset?",
  "Let's lock in the Hotel Sunroute Plaza booking for Day 1.",
  "Is there a day trip we can do to Mount Fuji?",
  "What are the luggage forwarding options from Haneda airport?",
  "Let's add a packing list checkmark for passport and visa.",
  "Where can we buy high-quality matcha green tea?",
  "How much does a bullet train ticket to Kyoto cost?",
  "Let's set a strict budget cap of ₹2,50,000 for the group.",
  "Can we visit a cat cafe or a themed cafe in Harajuku?"
];

async function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runStressTest() {
  console.log(`================================─────────────────────────────`);
  console.log(`🚀 Starting VMS 3.1 Multiplayer Stress Test`);
  console.log(`- Concurrent Active Users: ${NUM_CLIENTS}`);
  console.log(`- Target Messages Per Client: ${MESSAGES_PER_CLIENT}`);
  console.log(`- Target Total Message Load: ${TOTAL_MESSAGES_TARGET}`);
  console.log(`- Connection Endpoint: ${BACKEND_WS_URL}`);
  console.log(`================================─────────────────────────────\n`);

  const connections: Promise<void>[] = [];

  for (let i = 0; i < NUM_CLIENTS; i++) {
    connections.push(spawnClient(i));
    // Stagger connections slightly
    await delay(150);
  }

  // Wait for all client sessions to complete
  await Promise.all(connections);

  console.log(`\n================================─────────────────────────────`);
  console.log(`🏁 Stress Test Completed`);
  console.log(`================================─────────────────────────────`);
  
  // Aggregate Metrics
  let totalErrors = 0;
  const allLatencies: number[] = [];
  
  for (const c of stats) {
    totalErrors += c.errors.length;
    allLatencies.push(...c.latencies);
  }

  const avgLatency = allLatencies.length > 0 
    ? (allLatencies.reduce((a, b) => a + b, 0) / allLatencies.length).toFixed(2) 
    : 'N/A';
  const maxLatency = allLatencies.length > 0 
    ? Math.max(...allLatencies).toFixed(2) 
    : 'N/A';
  const minLatency = allLatencies.length > 0 
    ? Math.min(...allLatencies).toFixed(2) 
    : 'N/A';

  console.log(`- Total Connected Clients: ${NUM_CLIENTS}`);
  console.log(`- Total Messages Dispatched: ${totalSent}`);
  console.log(`- Total Frame Updates Received: ${totalReceived}`);
  console.log(`- Cumulative Connection Failures/Errors: ${totalErrors}`);
  console.log(`- Message Latency Metrics (RTT):`);
  console.log(`  - Average: ${avgLatency} ms`);
  console.log(`  - Minimum: ${minLatency} ms`);
  console.log(`  - Maximum: ${maxLatency} ms`);
  console.log(`================================─────────────────────────────\n`);
}

async function spawnClient(index: number): Promise<void> {
  const userId = `stress-user-${index}`;
  const userName = `Traveler-${index}`;
  const avatar = '🎒';
  const wsUrl = `${BACKEND_WS_URL}?userId=${userId}&userName=${userName}&avatar=${avatar}`;

  const clientStat: ClientStats = {
    id: userId,
    name: userName,
    messagesSent: 0,
    messagesReceived: 0,
    errors: [],
    latencies: []
  };
  stats.push(clientStat);

  return new Promise((resolve) => {
    const ws = new WebSocket(wsUrl);
    activeConnections++;

    ws.on('open', async () => {
      console.log(`[Join] ${userName} connected. Active connections: ${activeConnections}/${NUM_CLIENTS}`);

      // Wait for session initiation and sync
      await delay(1000);

      // Start sending messages
      for (let m = 0; m < MESSAGES_PER_CLIENT; m++) {
        if (ws.readyState !== WebSocket.OPEN) {
          clientStat.errors.push(`WebSocket closed during active chat run.`);
          break;
        }

        const promptText = TRIP_PROMPTS[(index + m) % TRIP_PROMPTS.length];
        const msgId = `msg-stress-${index}-${m}-${Date.now()}`;
        
        startTimes.set(msgId, Date.now());

        const payload = {
          type: 'message',
          text: `[Load-Test Message #${m + 1}] ${promptText}`
        };

        ws.send(JSON.stringify(payload));
        clientStat.messagesSent++;
        totalSent++;

        if (totalSent % 50 === 0 || totalSent === TOTAL_MESSAGES_TARGET) {
          console.log(`[Progress] Total Messages Dispatched: ${totalSent}/${TOTAL_MESSAGES_TARGET} (${((totalSent/TOTAL_MESSAGES_TARGET)*100).toFixed(1)}%)`);
        }

        // Stagger messaging rate to simulate realistic client typing bounds
        await delay(500 + Math.random() * 500);
      }

      // Keep connection alive for other clients to complete and state sync to finish
      await delay(5000);
      ws.close();
    });

    ws.on('message', (data: string) => {
      clientStat.messagesReceived++;
      totalReceived++;
      try {
        const payload = JSON.parse(data);
        
        // Track round-trip latencies for synced messages
        if (payload.type === 'message' && payload.message) {
          const timestamp = payload.message.timestamp;
          // Calculate delay if matching
          if (payload.message.userId === userId) {
            const sendTime = Array.from(startTimes.entries()).find(([k]) => k.includes(`-${index}-`))?.[1];
            if (sendTime) {
              clientStat.latencies.push(Date.now() - sendTime);
            }
          }
        }
      } catch (err) {
        clientStat.errors.push(`Failed parsing incoming frame: ${(err as Error).message}`);
      }
    });

    ws.on('error', (err) => {
      clientStat.errors.push(`WS Connection Error: ${err.message}`);
      console.error(`[Error] Client ${userName} experienced connection drop:`, err.message);
    });

    ws.on('close', () => {
      activeConnections--;
      resolve();
    });
  });
}

runStressTest().catch((err) => {
  console.error("Stress test runner aborted:", err);
});
