// frontend/src/types.ts

export interface UserProfile {
  name: string;
  age: number;
  phone?: string;
  personality?: {
    interests: string[];
    preferredStyle: 'formal' | 'casual' | 'playful';
    emotionState: 'happy' | 'sad' | 'neutral';
    messageCount: number;
    lastTopics: string[];
  };
}

export interface ImageStudioHandoff {
  version: 1;
  prompt: string;
  mode: 'generate' | 'edit';
  referenceImageUrls: string[];
  technical: boolean;
  manual?: boolean;
  sourceConversationId: string;
  sourceMessageId: string;
}

export interface ChatMessage {
  id?: string;
  role: 'user' | 'assistant';
  type?: 'text' | 'image_loading' | 'image_result' | 'image_error';
  intent?: 'chat' | 'image_generation' | 'image_edit' | 'image_understanding';
  content: string;
  timestamp: string;
  taskId?: string;
  imageTaskId?: string;
  status?: 'QUEUE' | 'WAITING' | 'RUNNING' | 'COMPLETED' | 'ERROR' | 'CANCELLED';
  streamStatus?: 'streaming' | 'completed' | 'cancelled' | 'failed';
  turnId?: string;
  attemptId?: string;
  streamError?: string;
  feedback?: 'up' | 'down' | null;
  followups?: string[];
  imageStudioRedirect?: boolean;
  imageStudioHandoff?: ImageStudioHandoff;
  billingError?: {
    kind: 'insufficient_balance';
    actionKey?: string;
    balanceNoa?: string;
    requiredNoa?: string;
    shortfallNoa?: string;
    retryable?: boolean;
    retryMessage?: string;
  };
  retryPayload?: {
    message: string;
    imageIds: string[];
    history: ChatMessage[];
    conversationId: string;
    clientMessageId: string;
  };
  imageUrl?: string;
  resultUrl?: string;
  images?: Array<{
    url: string;
    alt?: string;
  }>;
}

export interface Conversation {
  id: string;
  title: string;
  messages: ChatMessage[];
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}
