export interface UploadDraft {
  file: File | null;
  caption: string;
  source: string;
  permission: string;
  request: { id: string; operationId: string; file: File; metadata: { caption: string; source: string; permission: string; }; } | null;
}
