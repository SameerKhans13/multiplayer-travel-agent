"use client";

import React, { useState, useEffect, useRef } from 'react';
import dynamic from 'next/dynamic';

// @dnd-kit imports
import {
  DndContext,
  DragEndEvent,
  useSensor,
  useSensors,
  PointerSensor,
  KeyboardSensor
} from '@dnd-kit/core';
import {
  SortableContext,
  verticalListSortingStrategy,
  useSortable
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

// Dynamically import Leaflet Map to bypass SSR/Server Build 'window' errors in Next.js
const TravelMap = dynamic(() => import('./MapComponent'), { ssr: false });

// Types matching backend models
interface User {
  id: string;
  name: string;
  avatar: string;
  cursor?: { x: number; y: number };
  viewingDayIndex?: number;
  isTyping?: boolean;
}

interface Message {
  id: string;
  userId: string;
  userName: string;
  text: string;
  timestamp: number;
  isAgent?: boolean;
}

interface ItineraryItem {
  id: string;
  day: number;
  title: string;
  description: string;
  time?: string;
  cost?: string;
  costValue?: number;
  agentType?: string; // flight, hotel, restaurant, visa, weather, packing, general, etc.
  lat?: number;
  lng?: number;
  votes?: { [userId: string]: 'up' | 'down' };
  comments?: Array<{ userId: string; userName: string; text: string; timestamp: number }>;
  rating?: string;
  distanceFromStation?: string;
  checklistItems?: Array<{ id: string; task: string; checked: boolean; assignedUser?: string }>;
  weather?: { temp: string; condition: string };
  safety?: string;
  photoOverlay?: boolean;
}

interface DebugLogItem {
  timestamp: number;
  type: 'PAGING' | 'COMPRESSION' | 'PAGE_FAULT' | 'DESK_UPDATE';
  message: string;
}

interface ConstraintFact {
  id: string;
  roomId: string;
  type: 'MONEY' | 'DATES' | 'DIETARY_ALLERGIES' | 'CONFIRMED_BOOKINGS';
  subject: string;
  value: string;
  sourceTurn: number;
  extractedAt: number;
  extractedBy: 'model' | 'user';
  supersededBy?: string;
}

interface ActiveInterrogation {
  id: string;
  triggeredByTurn: number;
  candidatePageIds: string[];
  promptText: string;
  createdAt: number;
}

const AVATARS = ['✈️', '🌴', '🗺️', '📸', '🎒', '🧗', '🏄', '🍕', '🏰', '🍹'];

// Sortable Card Wrapper for Kanban column items using @dnd-kit
function SortableCard({
  item,
  selectedItemId,
  onSelect,
  onVote,
  onAddComment,
  onToggleChecklist,
  currentUserId
}: {
  item: ItineraryItem;
  selectedItemId: string | null;
  onSelect: (itemId: string) => void;
  onVote: (itemId: string, vote: 'up' | 'down' | null) => void;
  onAddComment: (itemId: string, text: string) => void;
  onToggleChecklist: (itemId: string, checklistItemId: string, checked: boolean) => void;
  currentUserId: string;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id });
  const [commentText, setCommentText] = useState('');
  const [showComments, setShowComments] = useState(false);

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.3 : 1,
  };

  const isSelected = item.id === selectedItemId;

  // Count Thumb votes
  const upVotes = Object.values(item.votes || {}).filter(v => v === 'up').length;
  const downVotes = Object.values(item.votes || {}).filter(v => v === 'down').length;
  const myVote = item.votes?.[currentUserId];

  // Map icons/styles by Agent Surface Type
  let cardBorder = 'border-slate-800';
  let badgeStyle = 'bg-slate-800 text-slate-400';
  let agentIcon = '📍';

  switch (item.agentType) {
    case 'flight':
      cardBorder = 'border-sky-800/80 hover:border-sky-500';
      badgeStyle = 'bg-sky-500/10 text-sky-400';
      agentIcon = '✈️';
      break;
    case 'hotel':
      cardBorder = 'border-emerald-800/80 hover:border-emerald-500';
      badgeStyle = 'bg-emerald-500/10 text-emerald-400';
      agentIcon = '🏨';
      break;
    case 'restaurant':
      cardBorder = 'border-amber-800/80 hover:border-amber-500';
      badgeStyle = 'bg-amber-500/10 text-amber-400';
      agentIcon = '🍕';
      break;
    case 'packing':
    case 'visa':
      cardBorder = 'border-purple-800/80 hover:border-purple-500';
      badgeStyle = 'bg-purple-500/10 text-purple-400';
      agentIcon = '📋';
      break;
    case 'weather':
      cardBorder = 'border-teal-800/80 hover:border-teal-500';
      badgeStyle = 'bg-teal-500/10 text-teal-400';
      agentIcon = '🌤️';
      break;
    case 'photo':
      cardBorder = 'border-pink-800/80 hover:border-pink-500';
      badgeStyle = 'bg-pink-500/10 text-pink-400';
      agentIcon = '📸';
      break;
    case 'safety':
      cardBorder = 'border-rose-900/80 hover:border-rose-500 bg-rose-950/10';
      badgeStyle = 'bg-rose-500/10 text-rose-400';
      agentIcon = '🚨';
      break;
  }

  const handleSendComment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentText.trim()) return;
    onAddComment(item.id, commentText.trim());
    setCommentText('');
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`bg-slate-900 border rounded-2xl p-4.5 space-y-2.5 transition shadow-lg relative select-none ${cardBorder} ${
        isSelected ? 'ring-2 ring-indigo-500 border-indigo-500' : ''
      }`}
    >
      {/* Draggable Handle Bar */}
      <div
        {...attributes}
        {...listeners}
        className="absolute top-2 right-2 p-1 text-slate-600 hover:text-slate-400 cursor-grab active:cursor-grabbing"
        title="Drag to reorder/move days"
      >
        <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 20 24">
          <path d="M7 8a1.5 1.5 0 100-3 1.5 1.5 0 000 3zm6 0a1.5 1.5 0 100-3 1.5 1.5 0 000 3zm-6 5a1.5 1.5 0 100-3 1.5 1.5 0 000 3zm6 0a1.5 1.5 0 100-3 1.5 1.5 0 000 3zm-6 5a1.5 1.5 0 100-3 1.5 1.5 0 000 3zm6 0a1.5 1.5 0 100-3 1.5 1.5 0 000 3z" />
        </svg>
      </div>

      {/* Card Header Surface */}
      <div className="flex items-center justify-between" onClick={() => onSelect(item.id)}>
        <span className={`text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-md ${badgeStyle}`}>
          {agentIcon} {item.agentType}
        </span>
        {item.time && (
          <span className="text-[10px] text-slate-400 font-mono bg-slate-950 px-2 py-0.5 rounded">
            ⏰ {item.time}
          </span>
        )}
      </div>

      {/* Title & Description Description */}
      <div onClick={() => onSelect(item.id)} className="cursor-pointer space-y-1">
        <h4 className="font-bold text-slate-100 text-sm leading-snug">{item.title}</h4>
        <p className="text-slate-400 text-xs leading-relaxed">{item.description}</p>
      </div>

      {/* Polymorphic Agent Outputs */}
      {item.agentType === 'hotel' && item.rating && (
        <div className="grid grid-cols-2 gap-2 text-[10px] bg-slate-950/60 p-2 rounded-xl">
          <div className="text-amber-400 font-bold flex items-center">⭐ Rating: {item.rating}</div>
          <div className="text-slate-400 truncate">🚇 {item.distanceFromStation}</div>
        </div>
      )}

      {item.agentType === 'restaurant' && item.rating && (
        <div className="flex justify-between items-center text-[10px] bg-slate-950/60 p-2 rounded-xl">
          <span className="text-emerald-400 font-semibold flex items-center">🌱 Vegetarian Certified</span>
          <span className="text-amber-400 font-bold">⭐ {item.rating}</span>
        </div>
      )}

      {item.agentType === 'weather' && item.weather && (
        <div className="flex items-center space-x-3 bg-teal-500/10 border border-teal-900/30 p-2 rounded-xl">
          <span className="text-2xl">☀️</span>
          <div className="text-[10px]">
            <div className="font-extrabold text-teal-300">{item.weather.temp}</div>
            <div className="text-slate-400">{item.weather.condition}</div>
          </div>
        </div>
      )}

      {item.agentType === 'photo' && (
        <div className="bg-pink-500/10 border border-pink-900/30 p-2 rounded-xl text-[10px] text-pink-400 font-bold flex items-center space-x-2">
          <span>📸 Golden Hour Overlays Enabled</span>
        </div>
      )}

      {/* Checklists for Packing and Visa Agents */}
      {(item.agentType === 'packing' || item.agentType === 'visa') && item.checklistItems && (
        <div className="bg-slate-950/80 p-2.5 rounded-xl border border-slate-800 space-y-1.5">
          {item.checklistItems.map((chk) => (
            <label key={chk.id} className="flex items-center space-x-2 cursor-pointer">
              <input
                type="checkbox"
                checked={chk.checked}
                onChange={(e) => onToggleChecklist(item.id, chk.id, e.target.checked)}
                className="rounded bg-slate-900 border-slate-700 text-indigo-500 focus:ring-0 w-3.5 h-3.5"
              />
              <span className={`text-[10px] ${chk.checked ? 'line-through text-slate-500' : 'text-slate-300'}`}>
                {chk.task}
              </span>
            </label>
          ))}
        </div>
      )}

      {/* Cost badge (Currency Conversion representation) */}
      {item.cost && (
        <div className="pt-2 border-t border-slate-800/60 flex items-center justify-between text-[11px] font-mono">
          <span className="text-slate-500 font-bold">💰 Estimate:</span>
          <div className="flex items-center space-x-1.5">
            <span className="text-emerald-400 font-extrabold">{item.cost}</span>
            {/* Show converted badge if not INR */}
            {!item.cost.includes('₹') && item.costValue && (
              <span className="text-[9px] bg-emerald-500/10 text-emerald-400 px-1 py-0.5 rounded">
                ~₹{item.costValue.toLocaleString('en-IN')}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Dynamic Collaborative Voting Buttons & Comments Toggle */}
      <div className="flex items-center justify-between pt-1 text-slate-500 text-[11px] font-semibold border-t border-slate-800/40">
        <div className="flex items-center space-x-2">
          {/* 👍 Up Vote */}
          <button
            onClick={() => onVote(item.id, myVote === 'up' ? null : 'up')}
            className={`flex items-center space-x-1 px-2 py-1 rounded-lg transition ${
              myVote === 'up' ? 'bg-indigo-500/20 text-indigo-400' : 'hover:bg-slate-800 text-slate-400'
            }`}
          >
            <span>👍</span> <span>{upVotes}</span>
          </button>

          {/* 👎 Down Vote */}
          <button
            onClick={() => onVote(item.id, myVote === 'down' ? null : 'down')}
            className={`flex items-center space-x-1 px-2 py-1 rounded-lg transition ${
              myVote === 'down' ? 'bg-rose-500/20 text-rose-400' : 'hover:bg-slate-800 text-slate-400'
            }`}
          >
            <span>👎</span> <span>{downVotes}</span>
          </button>
        </div>

        {/* Comment toggle */}
        <button
          onClick={() => setShowComments(!showComments)}
          className={`px-2 py-1 rounded-lg hover:bg-slate-800 text-slate-400 flex items-center space-x-1 ${
            showComments ? 'bg-slate-800 text-slate-200' : ''
          }`}
        >
          <span>💬</span> <span>{(item.comments || []).length}</span>
        </button>
      </div>

      {/* Inline Comments thread rendering */}
      {showComments && (
        <div className="bg-slate-950/60 p-2.5 rounded-xl border border-slate-800 text-[10px] space-y-2 mt-2">
          <div className="space-y-1.5 max-h-24 overflow-y-auto pr-1">
            {(item.comments || []).map((c, i) => (
              <div key={i} className="border-b border-slate-900 pb-1 last:border-0">
                <div className="flex justify-between font-bold text-slate-400">
                  <span>{c.userName}</span>
                  <span className="text-[8px] text-slate-500">
                    {new Date(c.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
                <p className="text-slate-300 mt-0.5 leading-normal">{c.text}</p>
              </div>
            ))}
            {(item.comments || []).length === 0 && (
              <div className="text-slate-600 text-center py-1">No comments yet.</div>
            )}
          </div>
          
          {/* Post Comment Input */}
          <form onSubmit={handleSendComment} className="flex gap-1.5 border-t border-slate-900 pt-1.5">
            <input
              type="text"
              placeholder="Add feedback..."
              className="flex-1 bg-slate-900 border border-slate-800 focus:outline-none rounded-lg px-2 py-1 text-[10px]"
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
            />
            <button
              type="submit"
              className="bg-indigo-600 hover:bg-indigo-700 text-white px-2 rounded-lg font-bold"
            >
              Post
            </button>
          </form>
        </div>
      )}
    </div>
  );
}

export default function Home() {
  const [phase, setPhase] = useState<'JOIN' | 'CHAT'>('JOIN');
  
  // Connection details
  const [roomId, setRoomId] = useState('japan-trip-2026');
  const [userName, setUserName] = useState('');
  const [userAvatar, setUserAvatar] = useState('✈️');
  const [userId, setUserId] = useState('');

  // Reconnection tracking states & refs
  const [reconnectAttempts, setReconnectAttempts] = useState(0);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const intentionalDisconnectRef = useRef(false);
  const reconnectTimeoutRef = useRef<any>(null);

  // Socket & status
  const [socket, setSocket] = useState<WebSocket | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const [isThinking, setIsThinking] = useState(false);

  // Synchronized Room State
  const [users, setUsers] = useState<User[]>([]);
  const [activeDesk, setActiveDesk] = useState<Message[]>([]);
  const [longTermSummaries, setLongTermSummaries] = useState<string[]>([]);
  const [itinerary, setItinerary] = useState<ItineraryItem[]>([]);
  const [budgetLimit, setBudgetLimit] = useState(200000);
  const [budgetUsed, setBudgetUsed] = useState(0);
  const [debugLog, setDebugLog] = useState<DebugLogItem[]>([]);
  const [activeInterrogation, setActiveInterrogation] = useState<ActiveInterrogation | null>(null);
  const [constraintFacts, setConstraintFacts] = useState<ConstraintFact[]>([]);

  // Local UX states
  const [inputText, setInputText] = useState('');
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [showPhotoOverlay, setShowPhotoOverlay] = useState(true);
  const [showSafetyOverlay, setShowSafetyOverlay] = useState(false);
  const [activeDayColumn, setActiveDayColumn] = useState<number>(1);
  const [collapsedDebug, setCollapsedDebug] = useState(true);

  const chatEndRef = useRef<HTMLDivElement>(null);

  // Configure DndKit Sensors
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 8, // Require dragging a few pixels before activating so clicks/votes still register!
      },
    })
  );

  // Initialize profile configurations
  useEffect(() => {
    const randomId = `u-${Math.random().toString(36).substring(2, 11)}`;
    setUserId(randomId);
    
    const travelNames = ['MangaFan', 'OtakuPath', 'PhotoZen', 'FujiHikers', 'RamenChaser', 'SakeNomad'];
    const randomName = travelNames[Math.floor(Math.random() * travelNames.length)] + `-${Math.floor(100 + Math.random() * 900)}`;
    setUserName(randomName);
    setUserAvatar(AVATARS[Math.floor(Math.random() * AVATARS.length)]);
  }, []);

  // Sync scroll to bottom on new messages
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeDesk, isThinking]);

  // Handle cursor moves to synchronize multiplayer presence pointers
  const handleMouseMove = (e: React.MouseEvent) => {
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    const container = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - container.left) / container.width) * 100;
    const y = ((e.clientY - container.top) / container.height) * 100;

    socket.send(JSON.stringify({
      type: 'presence_update',
      cursor: { x, y },
      viewingDayIndex: activeDayColumn,
      isTyping: inputText.trim().length > 0
    }));
  };

  // Connect to Bun WebSocket with graceful multiplayer automatic reconnection loops
  const handleConnect = (isRetry = false) => {
    if (!roomId.trim() || !userName.trim()) return;

    intentionalDisconnectRef.current = false;
    if (isRetry) {
      setIsReconnecting(true);
    } else {
      setReconnectAttempts(0);
      setIsReconnecting(false);
    }

    const wsUrl = `ws://localhost:8080/ws/${encodeURIComponent(roomId)}?userId=${encodeURIComponent(userId)}&userName=${encodeURIComponent(userName)}&avatar=${encodeURIComponent(userAvatar)}`;
    const ws = new WebSocket(wsUrl);

    ws.onopen = () => {
      setIsConnected(true);
      setIsReconnecting(false);
      setReconnectAttempts(0);
      setPhase('CHAT');
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        
        switch (data.type) {
          case 'init':
            setUsers(data.users || []);
            setActiveDesk(data.activeDesk || []);
            setLongTermSummaries(data.longTermSummaries || []);
            setItinerary(data.itinerary || []);
            setBudgetLimit(data.budgetLimit || 200000);
            setBudgetUsed(data.budgetUsed || 0);
            setDebugLog(data.debugLog || []);
            setActiveInterrogation(data.activeInterrogation || null);
            setConstraintFacts(data.constraintFacts || []);
            if (data.userId) setUserId(data.userId);
            break;

          case 'presence':
            setUsers(data.users || []);
            break;

          case 'message':
            setActiveDesk((prev) => [...prev, data.message]);
            if (data.activeDesk) setActiveDesk(data.activeDesk);
            if (data.debugLog) setDebugLog(data.debugLog);
            if (data.activeInterrogation !== undefined) setActiveInterrogation(data.activeInterrogation);
            break;

          case 'agent_thinking':
            setIsThinking(data.isThinking);
            if (data.debugLog) setDebugLog(data.debugLog);
            break;

          case 'agent_response':
            setIsThinking(false);
            if (data.activeDesk) setActiveDesk(data.activeDesk);
            if (data.longTermSummaries) setLongTermSummaries(data.longTermSummaries);
            if (data.itinerary) setItinerary(data.itinerary);
            if (data.budgetUsed !== undefined) setBudgetUsed(data.budgetUsed);
            if (data.debugLog) setDebugLog(data.debugLog);
            if (data.activeInterrogation !== undefined) setActiveInterrogation(data.activeInterrogation);
            if (data.constraintFacts !== undefined) setConstraintFacts(data.constraintFacts);
            break;

          case 'sync':
            if (data.activeDesk) setActiveDesk(data.activeDesk);
            if (data.longTermSummaries) setLongTermSummaries(data.longTermSummaries);
            if (data.itinerary) setItinerary(data.itinerary);
            if (data.budgetLimit !== undefined) setBudgetLimit(data.budgetLimit);
            if (data.budgetUsed !== undefined) setBudgetUsed(data.budgetUsed);
            if (data.debugLog) setDebugLog(data.debugLog);
            if (data.activeInterrogation !== undefined) setActiveInterrogation(data.activeInterrogation);
            if (data.constraintFacts !== undefined) setConstraintFacts(data.constraintFacts);
            break;
        }
      } catch (err) {
        console.error("Error parsing websocket payload:", err);
      }
    };

    ws.onclose = () => {
      setIsConnected(false);
      setSocket(null);

      // Gracefully attempt up to 5 background reconnections with backoffs before booting
      if (!intentionalDisconnectRef.current) {
        setReconnectAttempts((prevAttempts) => {
          const nextAttempt = prevAttempts + 1;
          if (nextAttempt <= 5) {
            setIsReconnecting(true);
            console.warn(`[Collab Connection] Link lost. Reconnect attempt ${nextAttempt}/5 in 2s...`);
            reconnectTimeoutRef.current = setTimeout(() => {
              handleConnect(true);
            }, 2000);
            return nextAttempt;
          } else {
            setIsReconnecting(false);
            setPhase('JOIN');
            return 0;
          }
        });
      } else {
        setPhase('JOIN');
      }
    };

    setSocket(ws);
  };

  // Sending Chat message
  const handleSendMessage = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputText.trim() || !socket || socket.readyState !== WebSocket.OPEN) return;

    socket.send(JSON.stringify({
      type: 'message',
      text: inputText.trim()
    }));

    setInputText('');
  };

  const handleResolveInterrogation = (pageId: string, text: string) => {
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify({
      type: 'resolve_interrogation',
      pageId,
      text: `[Selected]: ${text}`
    }));
  };

  const handleDeleteConstraint = (factId: string) => {
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify({
      type: 'delete_constraint',
      factId
    }));
  };

  // Voting Event WS Dispatcher
  const handleVoteItem = (itemId: string, vote: 'up' | 'down' | null) => {
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify({
      type: 'vote_item',
      itemId,
      vote
    }));
  };

  // Add Comment WS Dispatcher
  const handleAddComment = (itemId: string, text: string) => {
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify({
      type: 'add_comment',
      itemId,
      text
    }));
  };

  // Checklist Check Toggle Dispatcher
  const handleToggleChecklist = (itemId: string, checklistItemId: string, checked: boolean) => {
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify({
      type: 'update_checklist',
      itemId,
      checklistItemId,
      checked
    }));
  };

  // Budget CAP Editor WS Dispatcher
  const handleUpdateBudgetLimit = (limit: number) => {
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    // Sanitize input values locally to match backend constraints
    const sanitized = Math.max(0, Math.min(10000000, limit));
    socket.send(JSON.stringify({
      type: 'update_budget_limit',
      budgetLimit: sanitized
    }));
  };

  // Drag and drop sorting complete handler
  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over) return;

    const activeId = active.id.toString();
    const overId = over.id.toString();

    // 1. Locate dragged item
    const activeItemIndex = itinerary.findIndex(item => item.id === activeId);
    if (activeItemIndex === -1) return;
    const activeItem = itinerary[activeItemIndex];

    const updatedItinerary = [...itinerary];

    // 2. Identify if dropped over another sortable card, or directly over an empty day column
    const overItem = itinerary.find(item => item.id === overId);
    if (overItem) {
      // Swapped indices or moved days
      const targetDay = overItem.day;
      if (activeItem.day !== targetDay) {
        // Move item to new day column
        activeItem.day = targetDay;
      }
      
      // Perform simple splice sorting swap within list
      const overItemIndex = itinerary.findIndex(item => item.id === overId);
      updatedItinerary.splice(activeItemIndex, 1);
      updatedItinerary.splice(overItemIndex, 0, activeItem);
    } else if (overId.startsWith('day-col-')) {
      // Dropped directly on day column area (blank space)
      const targetDay = parseInt(overId.split('col-')[1], 10);
      activeItem.day = targetDay;
    }

    setItinerary(updatedItinerary);

    // 3. Sync update state across all multi-user socket endpoints
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({
        type: 'reorder_itinerary',
        itinerary: updatedItinerary
      }));
    }
  };

  const handleDisconnect = () => {
    intentionalDisconnectRef.current = true;
    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current);
    }
    if (socket) socket.close();
  };

  // Derive maximum column days dynamically (default to at least 3 columns)
  const maxDay = Math.max(3, itinerary.reduce((max, item) => Math.max(max, item.day), 1));
  const dayColumns = Array.from({ length: maxDay }, (_, i) => i + 1);

  // Budget Percentage Calculation for meter
  const budgetPercentage = Math.min(100, Math.round((budgetUsed / budgetLimit) * 100));

  if (phase === 'JOIN') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-950 font-sans text-slate-100 p-6 relative overflow-hidden bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-indigo-950/20 via-slate-950 to-slate-950">
        
        {/* Sleek background mesh patterns */}
        <div className="absolute inset-0 opacity-10 bg-[linear-gradient(to_right,#8080800a_1px,transparent_1px),linear-gradient(to_bottom,#8080800a_1px,transparent_1px)] bg-[size:14px_24px]" />
        
        <div className="w-full max-w-md bg-slate-900/80 backdrop-blur rounded-3xl border border-slate-800 shadow-2xl p-8 space-y-6 relative z-10">
          <div className="text-center space-y-2">
            <div className="inline-block p-4 bg-indigo-500/10 rounded-2xl text-indigo-400 mb-2 shadow-inner">
              <span className="text-3xl">🧭</span>
            </div>
            <h1 className="text-3xl font-extrabold tracking-tight bg-gradient-to-r from-indigo-400 via-sky-400 to-teal-400 bg-clip-text text-transparent">
              Travel Planner 3.0
            </h1>
            <p className="text-slate-400 text-sm">Autonomous Multiplayer Agent Platform</p>
          </div>

          <div className="space-y-4">
            <div>
              <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-2">Traveler Name</label>
              <input
                type="text"
                placeholder="My profile name..."
                className="w-full bg-slate-950/60 border border-slate-800 rounded-xl px-4 py-3 text-sm text-slate-200 placeholder-slate-600 focus:outline-none focus:ring-1 focus:ring-indigo-500 transition"
                value={userName}
                onChange={(e) => setUserName(e.target.value)}
              />
            </div>

            <div>
              <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-2">Choose Avatar</label>
              <div className="grid grid-cols-5 gap-2">
                {AVATARS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => setUserAvatar(emoji)}
                    className={`text-xl p-2 rounded-xl border transition-all duration-150 ${
                      userAvatar === emoji
                        ? 'bg-indigo-500/10 border-indigo-500 text-white scale-105 shadow shadow-indigo-500/20'
                        : 'bg-slate-950 border-slate-800/80 text-slate-500 hover:border-slate-700'
                    }`}
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-2">Room / Session Number</label>
              <input
                type="text"
                placeholder="japan-trip-2026"
                className="w-full bg-slate-950/60 border border-slate-800 rounded-xl px-4 py-3 font-mono text-xs text-indigo-400 placeholder-slate-600 focus:outline-none focus:ring-1 focus:ring-indigo-500 transition"
                value={roomId}
                onChange={(e) => setRoomId(e.target.value.toLowerCase().replace(/[^a-z0-9-_]/g, ''))}
              />
            </div>
          </div>

          <button
            onClick={() => handleConnect(false)}
            disabled={!userName.trim() || !roomId.trim()}
            className="w-full py-4 bg-gradient-to-r from-indigo-500 via-sky-500 to-teal-500 hover:opacity-90 disabled:opacity-50 text-white font-extrabold rounded-xl shadow-lg transition duration-200"
          >
            Launch Collaborative Board
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      onMouseMove={handleMouseMove}
      className="min-h-screen h-screen bg-slate-950 font-sans text-slate-100 flex flex-col overflow-hidden relative"
    >
      {/* Dynamic automatic reconnection notification overlay */}
      {isReconnecting && (
        <div className="absolute top-4 left-1/2 -translate-x-1/2 z-[10000] bg-slate-900/90 backdrop-blur border border-amber-500/40 text-amber-400 text-xs px-4 py-2 rounded-full shadow-2xl flex items-center space-x-2.5 animate-pulse">
          <span className="inline-block w-2.5 h-2.5 bg-amber-500 rounded-full animate-ping" />
          <span className="font-extrabold tracking-wide">Connection lost. Reconnecting... (Attempt {reconnectAttempts}/5)</span>
        </div>
      )}

      {/* Dynamic Multiplayer live cursors rendering layer */}
      {users.filter(u => u.id !== userId && u.cursor).map(u => (
        <div
          key={u.id}
          className="absolute pointer-events-none z-[9999] transition-all duration-75 select-none"
          style={{ left: `${u.cursor!.x}%`, top: `${u.cursor!.y}%` }}
        >
          <div className="text-xl -mt-2 -ml-2">🖱️</div>
          <div className="bg-slate-900 border border-indigo-500/40 text-[9px] text-indigo-300 font-bold px-2 py-0.5 rounded-full shadow-2xl whitespace-nowrap flex items-center space-x-1">
            <span>{u.avatar}</span>
            <span>{u.name} {u.isTyping ? '💬' : ''}</span>
          </div>
        </div>
      ))}

      {/* 1. Header Control Panel */}
      <header className="bg-slate-900 border-b border-slate-800/80 px-6 py-4 flex items-center justify-between shadow-md relative z-20 shrink-0">
        <div className="flex items-center space-x-4">
          <span className="text-3xl">🗺️</span>
          <div>
            <div className="flex items-center space-x-2">
              <h2 className="text-md font-extrabold text-slate-200">Session: <span className="font-mono text-indigo-400">{roomId}</span></h2>
              <span className="text-[9px] font-bold uppercase tracking-widest bg-emerald-500/10 text-emerald-400 px-2 py-0.5 rounded-md">VMS Enabled</span>
            </div>
            <div className="flex items-center text-xs text-slate-400 space-x-2 mt-0.5">
              <span className="inline-block w-2 h-2 bg-emerald-500 rounded-full animate-pulse" />
              <span>Multi-User Live Space</span>
            </div>
          </div>
        </div>

        {/* Live Tally Budget Meter Surface (Budget Agent UI) */}
        <div className="hidden md:flex items-center space-x-4 flex-1 max-w-sm mx-6 bg-slate-950 px-4 py-2 rounded-2xl border border-slate-800">
          <div className="flex-1 space-y-1">
            <div className="flex justify-between text-[10px] font-bold">
              <span className="text-slate-400">💰 BUDGET CAP METER</span>
              <span className="text-emerald-400 font-mono">
                ₹{budgetUsed.toLocaleString('en-IN')} / ₹{budgetLimit.toLocaleString('en-IN')}
              </span>
            </div>
            <div className="w-full bg-slate-900 rounded-full h-1.5 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  budgetPercentage > 90 ? 'bg-rose-500' : budgetPercentage > 70 ? 'bg-amber-500' : 'bg-emerald-500'
                }`}
                style={{ width: `${budgetPercentage}%` }}
              />
            </div>
          </div>
          <div className="flex flex-col text-right">
            <span className="text-[10px] font-bold text-slate-500">SET CAP</span>
            <input
              type="text"
              className="w-16 bg-transparent border-0 border-b border-slate-800 text-xs font-mono text-slate-200 focus:outline-none focus:border-indigo-500 text-right"
              value={budgetLimit}
              onChange={(e) => handleUpdateBudgetLimit(parseInt(e.target.value.replace(/\D/g, ''), 10) || 0)}
            />
          </div>
        </div>

        {/* Avatars presence grid */}
        <div className="flex items-center space-x-4">
          <div className="flex items-center space-x-1.5 bg-slate-950 px-3 py-1.5 rounded-full border border-slate-800/80">
            <div className="flex -space-x-1.5">
              {users.map((u) => (
                <div
                  key={u.id}
                  title={`${u.name} (Viewing Day ${u.viewingDayIndex || 1})`}
                  className={`w-7 h-7 rounded-full bg-slate-800 border-2 border-slate-950 flex items-center justify-center text-xs shadow-md relative ${
                    u.isTyping ? 'ring-2 ring-indigo-400 ring-offset-2 ring-offset-slate-950' : ''
                  }`}
                >
                  {u.avatar}
                  <span className="absolute -bottom-1 -right-1 text-[7px] bg-slate-900 border border-slate-800 text-indigo-300 font-bold px-0.5 rounded-full">
                    D{u.viewingDayIndex || 1}
                  </span>
                </div>
              ))}
            </div>
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider pl-1.5">
              {users.length} Live
            </span>
          </div>

          <button
            onClick={handleDisconnect}
            className="px-3.5 py-1.5 bg-rose-500/10 border border-rose-500/20 text-rose-400 hover:bg-rose-500 hover:text-white rounded-xl text-xs font-bold transition duration-150"
          >
            Leave Room
          </button>
        </div>
      </header>

      {/* 2. Primary Workspace Panel */}
      <div className="flex-1 flex overflow-hidden relative z-10 shrink min-h-0">
        
        {/* A. LEFT: Chat Planning Panel (3 columns) */}
        <section className="w-80 md:w-96 border-r border-slate-800/80 flex flex-col bg-slate-900/25 shrink-0">
          <div className="px-4 py-3 bg-slate-900/40 border-b border-slate-800/60 flex items-center justify-between">
            <span className="text-[10px] font-extrabold text-slate-400 uppercase tracking-widest">Co-planning Chat Room</span>
            <span className="text-[9px] bg-indigo-500/10 text-indigo-400 px-2 py-0.5 rounded font-mono">Workspace Sync</span>
          </div>

          {/* Active Chat Message Loop */}
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {activeDesk.map((msg) => (
              <div
                key={msg.id}
                className={`flex items-start space-x-2.5 p-3 rounded-2xl border transition-all ${
                  msg.isAgent
                    ? 'bg-indigo-950/20 border-indigo-900/30'
                    : 'bg-slate-900/40 border-slate-800/40 hover:bg-slate-900/60'
                }`}
              >
                <div className={`w-8 h-8 rounded-full flex items-center justify-center shadow text-md shrink-0 ${
                  msg.isAgent ? 'bg-indigo-600/30 border border-indigo-500/30' : 'bg-slate-800'
                }`}>
                  {msg.isAgent ? '🤖' : (users.find(u => u.id === msg.userId)?.avatar || '🎒')}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-baseline justify-between mb-0.5">
                    <span className={`text-xs font-bold truncate ${msg.isAgent ? 'text-indigo-300' : 'text-slate-300'}`}>
                      {msg.userName}
                    </span>
                    <span className="text-[9px] text-slate-500 shrink-0">
                      {new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed break-words">{msg.text}</p>
                </div>
              </div>
            ))}

            {isThinking && (
              <div className="flex items-center space-x-3 bg-indigo-950/10 p-3 rounded-2xl border border-indigo-900/20 animate-pulse">
                <span className="text-xl">🤖</span>
                <div className="space-y-1.5 flex-1">
                  <div className="h-2 bg-indigo-500/30 rounded w-1/3" />
                  <div className="h-1.5 bg-slate-800 rounded w-2/3" />
                </div>
              </div>
            )}

            {activeInterrogation && (
              <div className="bg-slate-900 border border-indigo-500/45 p-3.5 rounded-2xl space-y-3 shadow-md">
                <div className="flex items-center space-x-2">
                  <span className="text-xl">🤖</span>
                  <span className="text-[10px] font-extrabold text-indigo-400 uppercase tracking-widest">Memory Clarification</span>
                </div>
                <p className="text-xs text-slate-200 font-medium leading-relaxed">{activeInterrogation.promptText}</p>
                <div className="flex flex-wrap gap-1.5">
                  {activeInterrogation.candidatePageIds.map((pageId) => {
                    const text = longTermSummaries.find((s) => s.includes(pageId)) || `Archived Page ${pageId.substring(5, 8)}`;
                    return (
                      <button
                        key={pageId}
                        onClick={() => handleResolveInterrogation(pageId, text)}
                        className="px-2.5 py-1.5 bg-indigo-500/10 hover:bg-indigo-500/25 border border-indigo-500/35 text-[10px] font-bold text-indigo-300 rounded-xl transition duration-150 text-left leading-normal max-w-full truncate"
                      >
                        📄 {text.length > 50 ? text.substring(0, 50) + "..." : text}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div ref={chatEndRef} />
          </div>

          {/* Active Constraints / Invariants Panel */}
          {constraintFacts.length > 0 && (
            <div className="mx-3 my-2 p-3 bg-slate-950/80 border border-slate-800/85 rounded-2xl space-y-2 shrink-0">
              <div className="flex items-center justify-between text-[10px] font-extrabold text-slate-400 uppercase tracking-widest">
                <span className="flex items-center space-x-1">
                  <span>🔒</span> <span>Room Constraints ({constraintFacts.filter(f => f.supersededBy === null).length})</span>
                </span>
              </div>
              <div className="max-h-24 overflow-y-auto space-y-1.5 pr-1">
                {constraintFacts.filter(f => f.supersededBy === null).map((fact) => {
                  let tagColor = 'bg-slate-800 text-slate-400';
                  switch (fact.type) {
                    case 'MONEY': tagColor = 'bg-emerald-500/10 text-emerald-400'; break;
                    case 'DATES': tagColor = 'bg-sky-500/10 text-sky-400'; break;
                    case 'DIETARY_ALLERGIES': tagColor = 'bg-amber-500/10 text-emerald-400 animate-pulse'; break; // wait, let's keep it amber-400
                  }
                  if (fact.type === 'DIETARY_ALLERGIES') tagColor = 'bg-amber-500/10 text-amber-400';
                  if (fact.type === 'CONFIRMED_BOOKINGS') tagColor = 'bg-purple-500/10 text-purple-400';
                  return (
                    <div key={fact.id} className="flex items-center justify-between bg-slate-900/50 p-1.5 rounded-lg text-[10px]">
                      <div className="flex items-center space-x-1.5 min-w-0">
                        <span className={`px-1.5 py-0.5 rounded text-[8px] font-bold shrink-0 ${tagColor}`}>{fact.type}</span>
                        <span className="text-slate-300 truncate font-medium">{fact.value}</span>
                      </div>
                      <button
                        onClick={() => handleDeleteConstraint(fact.id)}
                        className="text-slate-500 hover:text-rose-400 font-bold px-1 transition"
                        title="Remove Constraint"
                      >
                        ✕
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* User chat input panel */}
          <form onSubmit={handleSendMessage} className="p-3 bg-slate-900/50 border-t border-slate-800/80 flex gap-2">
            <input
              type="text"
              placeholder="Suggest destinations, budgets, or changes..."
              className="flex-1 bg-slate-950/60 border border-slate-800 focus:border-indigo-500 focus:outline-none rounded-xl px-4 py-2.5 text-xs text-slate-200 placeholder-slate-600 transition"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
            />
            <button
              type="submit"
              disabled={!inputText.trim()}
              className="px-4 py-2.5 bg-indigo-500 hover:bg-indigo-600 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition duration-150 shrink-0 shadow-md"
            >
              Send
            </button>
          </form>
        </section>

        {/* B. CENTER & RIGHT PANELS SPLIT: Kanban and Live Map rendering area */}
        <section className="flex-1 flex flex-col overflow-hidden min-w-0">
          
          {/* Top segment: Horizontal Kanban Board */}
          <div className="flex-1 flex flex-col overflow-hidden min-h-0 bg-slate-950 border-b border-slate-800/60">
            <div className="px-5 py-3 bg-slate-900/20 border-b border-slate-800/40 flex items-center justify-between shrink-0">
              <div className="flex items-center space-x-2">
                <span className="text-xs font-extrabold text-slate-400 uppercase tracking-widest">Co-planning Board (Draggable columns)</span>
                <span className="text-[9px] font-bold bg-indigo-500/10 text-indigo-400 px-2 py-0.5 rounded-full">@dnd-kit integration</span>
              </div>
              
              {/* Day filter/focus triggers */}
              <div className="flex items-center space-x-1">
                <span className="text-[10px] text-slate-500 font-bold mr-1.5">MAP VIEW FOCUS:</span>
                {dayColumns.map(day => (
                  <button
                    key={day}
                    onClick={() => setActiveDayColumn(day)}
                    className={`px-2 py-0.5 rounded text-[10px] font-extrabold transition ${
                      activeDayColumn === day
                        ? 'bg-indigo-500 text-white'
                        : 'bg-slate-900 text-slate-400 hover:bg-slate-800'
                    }`}
                  >
                    D{day}
                  </button>
                ))}
              </div>
            </div>

            {/* Horizontal Kanban Columns Container */}
            <DndContext sensors={sensors} onDragEnd={handleDragEnd}>
              <div className="flex-1 flex overflow-x-auto p-5 gap-4 min-h-0 select-none">
                {dayColumns.map((day) => {
                  const dayItems = itinerary.filter(item => item.day === day);
                  const isDayFocused = activeDayColumn === day;

                  return (
                    <div
                      key={day}
                      className={`w-72 max-w-[18rem] bg-slate-900/10 border rounded-2xl flex flex-col shrink-0 overflow-hidden min-h-0 transition-all ${
                        isDayFocused ? 'border-indigo-500/50 bg-indigo-500/[0.01]' : 'border-slate-800/80 bg-slate-900/15'
                      }`}
                    >
                      {/* Column Header */}
                      <div className="p-3 border-b border-slate-800 flex items-center justify-between shrink-0">
                        <div className="flex items-center space-x-2">
                          <span className={`text-[11px] font-extrabold px-2.5 py-0.5 rounded-full ${
                            isDayFocused ? 'bg-indigo-500 text-white shadow' : 'bg-slate-800 text-slate-400'
                          }`}>
                            Day {day}
                          </span>
                          <span className="text-[10px] text-slate-500 font-bold">
                            {dayItems.length} {dayItems.length === 1 ? 'stop' : 'stops'}
                          </span>
                        </div>
                        {/* Day weather chip if present */}
                        {itinerary.find(item => item.day === day && item.agentType === 'weather')?.weather && (
                          <span className="text-[10px] text-teal-400 bg-teal-500/10 px-2 py-0.5 rounded font-extrabold">
                            ☀️ {itinerary.find(item => item.day === day && item.agentType === 'weather')?.weather?.temp}
                          </span>
                        )}
                      </div>

                      {/* Drop Target Sortable Container */}
                      <SortableContext items={dayItems.map(item => item.id)} strategy={verticalListSortingStrategy}>
                        <div
                          id={`day-col-${day}`}
                          className="flex-1 overflow-y-auto p-3.5 space-y-3 pr-1"
                        >
                          {dayItems
                            .filter(item => item.agentType !== 'weather' && item.agentType !== 'packing') // Hide meta cards from Kanban stack to keep it clean
                            .map((item) => (
                              <SortableCard
                                key={item.id}
                                item={item}
                                selectedItemId={selectedItemId}
                                onSelect={setSelectedItemId}
                                onVote={handleVoteItem}
                                onAddComment={handleAddComment}
                                onToggleChecklist={handleToggleChecklist}
                                currentUserId={userId}
                              />
                            ))}
                          {dayItems.filter(item => item.agentType !== 'weather' && item.agentType !== 'packing').length === 0 && (
                            <div className="h-32 border-2 border-dashed border-slate-800/60 rounded-xl flex items-center justify-center text-slate-600 text-xs text-center p-4">
                              Drag activities here
                            </div>
                          )}
                        </div>
                      </SortableContext>
                    </div>
                  );
                })}
              </div>
            </DndContext>
          </div>

          {/* Bottom segment: Split Map & Pack lists */}
          <div className="h-80 md:h-[400px] grid grid-cols-1 md:grid-cols-12 shrink-0">
            
            {/* Direct Leaflet Map rendering frame (8 columns) */}
            <div className="md:col-span-8 border-r border-slate-800">
              <TravelMap
                itinerary={itinerary}
                selectedItemId={selectedItemId}
                onCardSelect={setSelectedItemId}
                showPhotoOverlay={showPhotoOverlay}
                showSafetyOverlay={showSafetyOverlay}
              />
            </div>

            {/* Checklist lists / Overlays Toggle Panel (4 columns) */}
            <div className="md:col-span-4 bg-slate-900/10 p-5 flex flex-col overflow-y-auto space-y-4">
              <div className="text-[10px] font-bold text-slate-500 uppercase tracking-widest pb-1.5 border-b border-slate-800">
                🗺️ MAP SURFACE CONTROLS
              </div>
              
              {/* Map Layer toggles */}
              <div className="grid grid-cols-2 gap-2 text-xs">
                <button
                  onClick={() => setShowPhotoOverlay(!showPhotoOverlay)}
                  className={`p-2.5 rounded-xl border font-bold flex items-center justify-center space-x-1.5 transition ${
                    showPhotoOverlay
                      ? 'bg-pink-500/10 border-pink-500/40 text-pink-400 shadow shadow-pink-500/5'
                      : 'bg-slate-950 border-slate-800 hover:border-slate-700 text-slate-500'
                  }`}
                >
                  <span>📸</span>
                  <span>Photo Overlays</span>
                </button>

                <button
                  onClick={() => setShowSafetyOverlay(!showSafetyOverlay)}
                  className={`p-2.5 rounded-xl border font-bold flex items-center justify-center space-x-1.5 transition ${
                    showSafetyOverlay
                      ? 'bg-rose-500/10 border-rose-500/40 text-rose-400 shadow shadow-rose-500/5'
                      : 'bg-slate-950 border-slate-800 hover:border-slate-700 text-slate-500'
                  }`}
                >
                  <span>🚨</span>
                  <span>Safety Radar</span>
                </button>
              </div>

              {/* Sidebar packing list if populated (Packing Agent UI surface) */}
              {itinerary.find(item => item.agentType === 'packing')?.checklistItems && (
                <div className="flex-1 flex flex-col min-h-0 bg-slate-950/60 p-4.5 rounded-2xl border border-slate-800 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-extrabold text-indigo-400 uppercase tracking-wider">🧳 Packing Checklist</span>
                    <span className="text-[9px] bg-slate-900 text-slate-500 px-2 py-0.5 rounded font-mono">Packing Agent</span>
                  </div>
                  <div className="flex-1 overflow-y-auto space-y-2 max-h-44 pr-1">
                    {itinerary
                      .find(item => item.agentType === 'packing')!
                      .checklistItems!.map(chk => (
                        <label key={chk.id} className="flex items-center space-x-2.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={chk.checked}
                            onChange={(e) => handleToggleChecklist(
                              itinerary.find(item => item.agentType === 'packing')!.id,
                              chk.id,
                              e.target.checked
                            )}
                            className="rounded bg-slate-900 border-slate-800 text-indigo-500 focus:ring-0 w-4 h-4"
                          />
                          <span className={`text-xs ${chk.checked ? 'line-through text-slate-500' : 'text-slate-200'}`}>
                            {chk.task}
                          </span>
                        </label>
                      ))}
                  </div>
                </div>
              )}
            </div>

          </div>

        </section>

      </div>

      {/* 3. COLLAPSIBLE VMS COGNITIVE DEBUGGER PANEL (Collapsible Dev Panel overlay) */}
      <div className={`absolute bottom-4 left-[21rem] md:left-[25rem] z-[1000] w-80 rounded-2xl border border-slate-800 bg-slate-950/95 backdrop-blur shadow-2xl transition-all duration-300 ${
        collapsedDebug ? 'h-10 overflow-hidden' : 'h-[420px] flex flex-col'
      }`}>
        {/* Panel Header */}
        <div
          onClick={() => setCollapsedDebug(!collapsedDebug)}
          className="px-4 py-2.5 bg-slate-900 border-b border-slate-800 flex items-center justify-between cursor-pointer select-none"
        >
          <span className="text-[10px] font-extrabold text-indigo-400 uppercase tracking-wider flex items-center space-x-1.5">
            <span>⚙️</span>
            <span>VMS COGNITIVE DEBUG PANEL</span>
          </span>
          <span className="text-slate-500 text-xs font-mono">{collapsedDebug ? 'Expand' : 'Collapse'}</span>
        </div>

        {/* Debug Logs list stream */}
        {!collapsedDebug && (
          <div className="flex-1 overflow-y-auto p-4 space-y-4 font-mono text-[10px] leading-relaxed">
            
            {/* Active Desk state */}
            <div className="bg-slate-900/60 p-2.5 rounded-xl border border-slate-800">
              <div className="flex justify-between items-center border-b border-slate-800 pb-1 mb-1.5">
                <span className="text-[9px] font-bold text-sky-400">1. L1 ACTIVE DESK (MAX 6)</span>
                <span className="text-slate-500">{activeDesk.length}/6</span>
              </div>
              <div className="space-y-1">
                {activeDesk.map((msg, idx) => (
                  <div key={msg.id} className="text-slate-400 flex justify-between border-b border-slate-950 pb-0.5">
                    <span className="truncate max-w-[130px]">D[{idx}] {msg.userName}:</span>
                    <span className="text-slate-300 truncate max-w-[120px]">{msg.text}</span>
                  </div>
                ))}
                {activeDesk.length === 0 && <div className="text-slate-600 text-center py-1">Desk workspace empty</div>}
              </div>
            </div>

            {/* Long-term Digests digests */}
            <div className="bg-slate-900/60 p-2.5 rounded-xl border border-slate-800">
              <div className="flex justify-between items-center border-b border-slate-800 pb-1 mb-1.5">
                <span className="text-[9px] font-bold text-emerald-400">2. L3 COMPRESSIVE DIGESTS</span>
                <span className="text-slate-500">{longTermSummaries.length} files</span>
              </div>
              <div className="space-y-2">
                {longTermSummaries.map((digest, i) => (
                  <div key={i} className="text-slate-400 border-b border-slate-950 pb-1.5 last:border-0 last:pb-0">
                    <span className="text-emerald-500 font-bold">Digest #{i+1}:</span>
                    <p className="text-slate-300 text-[9px] mt-0.5 leading-normal">{digest}</p>
                  </div>
                ))}
                {longTermSummaries.length === 0 && (
                  <div className="text-slate-600 text-center py-1">Empty (Needs 6+ conversation turns)</div>
                )}
              </div>
            </div>

            {/* Event Bus list log */}
            <div className="space-y-1.5">
              <span className="text-[9px] font-bold text-indigo-400 uppercase block pb-1 border-b border-slate-800">3. VMS COGNITIVE EVENT BUS</span>
              <div className="space-y-1.5 max-h-[120px] overflow-y-auto pr-1">
                {debugLog.map((log, i) => (
                  <div key={i} className="bg-slate-900/40 p-2 rounded border border-slate-800/40">
                    <div className="flex justify-between text-[8px] mb-1">
                      <span className={`font-bold ${
                        log.type === 'PAGING' ? 'text-sky-400' :
                        log.type === 'COMPRESSION' ? 'text-emerald-400' :
                        log.type === 'PAGE_FAULT' ? 'text-rose-400' : 'text-purple-400'
                      }`}>
                        [{log.type}]
                      </span>
                      <span className="text-slate-500">
                        {new Date(log.timestamp).toLocaleTimeString([], { hour12: false })}
                      </span>
                    </div>
                    <p className="text-slate-300 text-[9px] leading-normal">{log.message}</p>
                  </div>
                ))}
              </div>
            </div>

          </div>
        )}
      </div>

    </div>
  );
}
