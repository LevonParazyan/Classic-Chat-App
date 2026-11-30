export interface AttachmentDto {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  isImage: boolean;
  comment: string;
}

export interface MessageDto {
  id: number;
  chatId: number;
  author: { id: number; username: string } | null;
  body: string;
  createdAt: string;
  editedAt: string | null;
  replyTo: { id: number; author: string | null; body: string } | null;
  attachments: AttachmentDto[];
}
