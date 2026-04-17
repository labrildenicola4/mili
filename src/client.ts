// Mili — Client entrypoint
// Safe to import from browser/React environments (includes "use client" banner)

// Components
export { MiliChat } from './components/MiliChat';
export { MiliMessage, ToolCallIndicator } from './components/MiliMessage';
export { MiliInput } from './components/MiliInput';
export { MiliUsageBadge } from './components/MiliUsageBadge';

// Hooks
export { useChat } from './hooks/use-chat';
export { useSubscription } from './hooks/use-subscription';

// Types (safe — no runtime code)
export type {
  ChatMessage,
  ChatVisualization,
  ChatUsage,
  GroundingSource,
  StreamChunk,
  MiliTheme,
  MiliConfig,
} from './types';
export { TOOL_DISPLAY_NAMES } from './types';
