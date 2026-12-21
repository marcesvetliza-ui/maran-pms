import type pg from 'pg';
import type {SupportTicket, SupportDiagnosis} from '../../shared/programming-support';
import type {ChatStore} from './chat-store';
import type {CodeSource} from './source';

/** Server-injected runtime seam. No request body or environment flag selects it. */
export interface SupportChatRuntime {
  readonly id: string;
  readonly label: string;
  readonly installationId: string;
  readonly model?: string;
  readonly pricing?: { model: string; input: number; cachedInput: number; output: number; conservative?: boolean };
  readonly dailyCapMicros?: number;
  readonly investigationLimit?: number;
  /** Owner receives a review request; this never grants mutation tools. */
  readonly ownerReview?: boolean;
  run(input: {ticket: SupportTicket; images: string[]; store: ChatStore; pool: pg.Pool; source: CodeSource}): Promise<{
    text: string; clarification?: boolean; report?: SupportDiagnosis; requiresHumanReview?: boolean;
  }>;
}
