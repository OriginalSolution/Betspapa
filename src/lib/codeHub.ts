import { apiJson } from './apiJson';

export type CodeHubLeg = {
  eventId: string;
  home: string;
  away: string;
  label: string;
  market: string;
  odds: number;
  kickoff: string;
  sharedOn: number;
};

export type CodeHubSlip = {
  id: string;
  marketId: string;
  marketName: string;
  code: string | null;
  link: string;
  footballCode: string | null;
  footballLink: string;
  legCount: number;
  totalOdds: number;
  legs: CodeHubLeg[];
};

export type CodeHubMasterSlip = {
  id: string;
  marketId: string;
  marketName: string;
  code: string | null;
  link: string;
  footballCode: string | null;
  footballLink: string;
  legCount: number;
  totalOdds: number;
};

export type CodeHubView = {
  source: string;
  label: string;
  blurb: string;
  day: string;
  collectedAt: string;
  codesRead: number;
  truncated: boolean;
  picksKept: number;
  markets: Array<{ id: string; name: string; slips: CodeHubSlip[] }>;
  masters: Array<{ index: number; label: string; full: boolean; size: number; slips: CodeHubMasterSlip[] }>;
  unbooked: number;
  error: string;
};

export function fetchCodeHub(): Promise<CodeHubView> {
  return apiJson<CodeHubView>('/api/code-hub', 'Code Hub');
}
