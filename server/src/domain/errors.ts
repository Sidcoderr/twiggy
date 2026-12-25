/** A rule violation the caller (user, agent or MCP client) can act on. Never a crash. */
export class DomainError extends Error {
  constructor(
    public code: ErrorCode,
    message: string,
    public details: Record<string, unknown> = {},
    public status = 400,
  ) {
    super(message);
  }
}

export type ErrorCode =
  | "UNAUTHORIZED"
  | "NOT_FOUND"
  | "VALIDATION"
  | "ALLERGEN_CONFLICT"
  | "DIET_CONFLICT"
  | "RESTAURANT_CLOSED"
  | "OUT_OF_DELIVERY_AREA"
  | "CART_RESTAURANT_MISMATCH"
  | "CART_EMPTY"
  | "BUDGET_EXCEEDED"
  | "CONFIRMATION_REQUIRED"
  | "CONFIRMATION_INVALID"
  | "CONFIRMATION_EXPIRED"
  | "CONFIRMATION_USED"
  | "CART_CHANGED"
  | "ACK_REQUIRED"
  | "NOT_CANCELLABLE"
  | "EMAIL_TAKEN"
  | "BAD_CREDENTIALS";
