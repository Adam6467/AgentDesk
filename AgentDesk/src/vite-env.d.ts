/// <reference types="vite/client" />
import { AgentDeskAPI } from '../shared/types';

declare global {
  interface Window {
    agentdesk: AgentDeskAPI;
  }
}

export {};