export type LtbLinkStatus = "pending" | "connected" | "invalid";

export type LtbConnectionStatus = LtbLinkStatus | "none";

export interface LtbAppPassword {
  ciphertext: string;
  iv: string;
  tag: string;
}

export interface LtbUserDocument {
  oauthId: string;
  ltbLogin: string | null;
  ltbStatus: LtbLinkStatus | null;
  ltbAppPassword: LtbAppPassword | null;
  pendingRequestAt?: Date;
  ltbPasswordRequestedAt: Date | null;
  ltbConnectedAt: Date | null;
  updatedAt: Date;
}
