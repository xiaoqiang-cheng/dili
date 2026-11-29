import { createContext, useContext } from 'react';
import type { Session } from '../shared/types';

/** What the diff review bar needs from the app: who could receive a batch of
 * notes, how to jump to a session, and where to say what happened. */
export interface ReviewHost { sessions: Session[]; openSession: (session: Session) => void; notify: (message: string) => void }
export const ReviewContext = createContext<ReviewHost | null>(null);
export const useReviewHost = () => useContext(ReviewContext);
