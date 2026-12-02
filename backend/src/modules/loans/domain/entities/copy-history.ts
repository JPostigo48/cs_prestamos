export interface CopyHistoryEvent {
  id: string;
  at: Date;
  copyId: string;
  copyCode: string | null;
  action: string;
  before: { status: string | null; condition: string | null };
  after: { status: string | null; condition: string | null };
  actorName: string | null;
  observation: string | null;
}
