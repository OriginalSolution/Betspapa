import { apiJson } from './apiJson';
import type { DeskId } from './engineSlips';

export type CodeHubLeg = {
  eventId: string;
  home: string;
  away: string;
  label: string;
  market: string;
  odds: number;
  kickoff: string;
};

export type CodeHubBook = {
  desk: DeskId;
  code: string;
  link: string;
};

export type CodeHubSlip = {
  id: string;
  marketId: string;
  marketName: string;
  legCount: number;
  totalOdds: number;
  legs: CodeHubLeg[];
  books: CodeHubBook[];
};

export type CodeHubMasterSlip = {
  id: string;
  marketId: string;
  marketName: string;
  legCount: number;
  totalOdds: number;
  books: CodeHubBook[];
};

export type CodeHubView = {
  label: string;
  day: string;
  markets: Array<{ id: string; name: string; slips: CodeHubSlip[] }>;
  masters: Array<{ index: number; label: string; full: boolean; size: number; slips: CodeHubMasterSlip[] }>;
};

export function fetchCodeHub(): Promise<CodeHubView> {
  return apiJson<CodeHubView>('/api/code-hub', 'Code Hub');
}
