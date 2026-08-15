# AI Travel Agent Cognitive Execution Flow

This document details the complete end-to-end cognitive execution flow of our Multiplayer AI Travel Agent system. It highlights how the Multi-Model pipeline, the Fast-Path Router, the Virtual Memory System (VMS), and the Concurrency Locks coordinate to handle user requests in real time.

---

## 🗺️ Complete Cognitive Flowchart

```mermaid
graph TD
    %% 1. WebSocket Entry
    Start["User Message Sent via WebSocket"] -->|Incoming JSON| WS["WebSocket Router (backend/src/index.ts)"]
    
    %% 2. Mutex Lock Check
    WS --> LockCheck{"Is Agent Thinking? (room.isAgentThinking)"}
    LockCheck -->|YES| Queue["Flag 'room.pendingAgentRun = true' <br> Queue request sequentially"]
    LockCheck -->|NO| Lock["Set 'room.isAgentThinking = true' <br> Broadcast 'agent_thinking: true'"]
    
    %% 3. Fast-Path Gatekeeper
    Lock --> BypassCheck{"Match Retroactive Keywords? <br> (earlier, discussed, hotel, etc.)"}
    BypassCheck -->|NO (0ms)| MainAgent["Main Travel Agent (Gemini 3.5 Flash)"]
    BypassCheck -->|YES| LiteRouter["Page-Fault Router (Gemini 3.5 Flash-Lite)"]
    
    %% 4. Page Fault Evaluation
    LiteRouter --> FaultCheck{"Is Page Fault Detected? <br> (pageIndex >= 0)"}
    FaultCheck -->|NO| MainAgent
    FaultCheck -->|YES| PageFault["Trigger PAGE_FAULT <br> Fetch raw Page from PageStore <br> Inject into active context scope"]
    PageFault --> MainAgent
    
    %% 5. Main Agent Response & Mutation
    MainAgent -->|Enforce Strict agentResponseSchema| Parse["Bulletproof Sanitizer & Parser <br> (extractAndParseJSON)"]
    Parse --> Mutate["Update room.itinerary with new plans <br> Push Agent Response to L1 Active Desk"]
    
    %% 6. Async Background Paging (L1 -> L2/L3)
    Mutate --> PagingCheck{"Active Desk > 6 Messages?"}
    PagingCheck -->|NO| Reply["Unlock room.isAgentThinking <br> Broadcast 'agent_response'"]
    PagingCheck -->|YES| AsyncPaging["Fire Async runPagingLifecycle (Background)"]
    
    AsyncPaging --> Segment["Slice oldest 4 messages <br> Flush to MemoryPage Store (L2)"]
    Segment --> Compress["Compressive Engine (Gemini 3.5 Flash-Lite) <br> Synthesize L3 Semantic Digest"]
    Compress --> DonePaging["Append Semantic Digest to longTermSummaries"]
    
    %% 7. sequential run trigger
    Reply --> SeqCheck{"Is room.pendingAgentRun flagged?"}
    SeqCheck -->|YES| SeqTrigger["Trigger next sequential agent run"]
    SeqCheck -->|NO| End["Standby for next user query"]

    classDef lockStyle fill:#f9f,stroke:#333,stroke-width:2px;
    classDef llmStyle fill:#bbf,stroke:#333,stroke-width:2px;
    classDef memStyle fill:#bfb,stroke:#333,stroke-width:2px;
    class WS,LockCheck,Queue,Lock lockStyle;
    class LiteRouter,MainAgent,Compress llmStyle;
    class PageFault,Segment,Compress,DonePaging memStyle;
```

---

## 🛠️ Detailed Step-by-Step Breakdown

### Step 1: WebSocket Dispatch & Concurrency Lock
* **Location**: `backend/src/index.ts` $\to$ WebSocket handler
* **Process**: When a user types a message, it is broadcast to all users. If the message qualifies to trigger the travel agent, the handler routes it through the sequential mutex queue (`triggerAgentRun`).
* **Mutex Lock**:
  * If `room.isAgentThinking` is `true`, the system sets `room.pendingAgentRun = true` and exits. This **queues** the execution sequentially, preventing concurrent API overwrite collisions.
  * If `false`, it claims the lock, sets `isAgentThinking = true`, and broadcasts the `agent_thinking` state to all clients to show loading indicators.

### Step 2: The Fast-Path Gatekeeper
* **Location**: `backend/src/memoryController.ts` $\to$ `detectAndFetchPageFault()`
* **Process**: Before invoking the LLM, a local regex is evaluated against the user's message:
  ```typescript
  const RETROACTIVE_KEYWORDS = /\b(earlier|previously|before|remember|first|history|past|original|back|prior|hotel|flight|budget|discussed|said|revert|change|previous|page|old)\b/i;
  ```
  * **No Match**: Returns `null` immediately. The expensive routing call is bypassed, adding **0ms** of overhead to normal, immediate turns.
  * **Match**: Proceeds to Step 3.

### Step 3: L2 Page-Fault Router
* **Location**: `backend/src/memoryController.ts` $\to$ `detectAndFetchPageFault()`
* **Model**: **Gemini 3.5 Flash-Lite** (Highly-optimized for ultra-fast classification, routing in **~150ms**).
* **Process**: Gemini analyzes the user's query alongside L3 compressive memory summaries. 
  * If the user is referencing a detail paged out of L1 (e.g., *Index 2*), it outputs `{"pageIndex": 2}`.
  * If not, it outputs `{"pageIndex": -1}`.
* **Retrieval (Demand Paging)**: If a fault is triggered, the system fetches the raw, uncompressed messages of Page 2 from the `pageStore` (L2) and injects it as an active context block for the main agent run.

### Step 4: Main Travel Agent Execution
* **Location**: `backend/src/memoryController.ts` $\to$ `getAgentResponse()`
* **Model**: **Gemini 3.5 Flash** (Provides deep reasoning, layout logic, and strict schema adherence).
* **Process**: Prompted with the active L1 desk, L3 compressive summaries, and any retrieved L2 page context.
* **Schema Enforcement**: Natively enforces the output layout using `agentResponseSchema`:
  ```json
  {
    "itinerary": [ ... ],
    "reply": "Conversational reply"
  }
  ```
* **Extraction**: Routes the raw LLM output string through our bulletproof parser (`extractAndParseJSON`) which strip-fences markdown and automatically corrects common LLM-JSON syntax irregularities.

### Step 5: State Mutation & Synchronized Broadcast
* **Location**: `backend/src/index.ts` $\to$ `triggerAgentRun()`
* **Process**: The system applies the agent's new conversational response to the active L1 desk and mutates the structured Room Itinerary state (`room.itinerary`). It immediately broadcasts the completed response to all clients on Port `8080`, updating their UI boards simultaneously.

### Step 6: Asynchronous Paging & Compression (Background Sweep)
* **Location**: `backend/src/index.ts` $\to$ `runPagingLifecycle()`
* **Process**: Once the broadcast has been fired, a non-blocking background sweep checks if L1 ("Active Desk") exceeds 6 messages. If so:
  1. Slices off the oldest 4 messages.
  2. Stores them permanently as a raw `MemoryPage` in L2 `pageStore`.
  3. Invokes the **Compressive Engine** (**Gemini 3.5 Flash-Lite**) to synthesize those 4 messages into a single high-density L3 summary sentence.
  4. Appends the sentence to `room.longTermSummaries` and frees L1 space.

### Step 7: Sequential Queue Processing
* **Location**: `backend/src/index.ts` $\to$ `triggerAgentRun()`
* **Process**: The mutex lock is released (`room.isAgentThinking = false`). The system evaluates `room.pendingAgentRun`:
  * If `true`, it immediately fires another run sequentially to process the next queued inputs.
  * If `false`, it stands by.
