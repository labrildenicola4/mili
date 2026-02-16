// Mili - AI Sports Assistant
// Main entry point — exports everything the host app needs

// Components
export { MiliChat } from './components/MiliChat';
export { MiliMessage, ToolCallIndicator } from './components/MiliMessage';
export { MiliInput } from './components/MiliInput';
export { MiliUsageBadge } from './components/MiliUsageBadge';

// Hooks
export { useChat } from './hooks/use-chat';
export { useSubscription } from './hooks/use-subscription';

// Server-side: API handler + tool registration
export { handleMiliChat, FREE_DAILY_LIMIT } from './api/chat-handler';
export { registerToolHandlers, TOOL_DECLARATIONS, executeToolCall } from './lib/tools';
export { getGeminiClient, getSystemPrompt, GEMINI_MODEL } from './lib/gemini';

// Types
export type {
  ChatMessage,
  ChatUsage,
  StreamChunk,
  MiliTheme,
  MiliConfig,
} from './types';
export { TOOL_DISPLAY_NAMES } from './types';

// CSS path (host app imports this in their globals.css or layout)
// import '@ball-knowledge/mili/src/styles/mili.css';
