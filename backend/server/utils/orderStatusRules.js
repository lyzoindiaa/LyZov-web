const ApiError = require("./ApiError");

const FORWARD_STATUSES = ["pending", "processing", "shipped", "delivered"];
const TERMINAL_STATUSES = ["cancelled", "refunded"];

/**
 * Active fulfillment statuses cannot move backward (e.g. processing → pending).
 * Terminal states (cancelled, refunded, delivered) are locked against arbitrary status flips.
 */
function assertForwardStatusTransition(prevStatus, nextStatus) {
  if (!nextStatus || prevStatus === nextStatus) return;

  if (TERMINAL_STATUSES.includes(prevStatus)) {
    throw ApiError.badRequest(
      `Cannot change order status from "${prevStatus}" to "${nextStatus}". Cancelled and refunded orders are permanently locked.`
    );
  }

  if (prevStatus === "delivered") {
    throw ApiError.badRequest(
      `Delivered orders are locked and cannot be changed to "${nextStatus}". Use the Return & Refund workflow for post-delivery returns.`
    );
  }

  if (prevStatus === "shipped" && TERMINAL_STATUSES.includes(nextStatus)) {
    throw ApiError.badRequest(
      `Cannot cancel an order that has already shipped. Once courier RTO delivery back to warehouse is confirmed, cancellation and refund run automatically.`
    );
  }

  const fromIdx = FORWARD_STATUSES.indexOf(prevStatus);
  const toIdx = FORWARD_STATUSES.indexOf(nextStatus);

  if (fromIdx === -1 || toIdx === -1) return;

  if (toIdx < fromIdx) {
    throw ApiError.badRequest(
      `Cannot revert order from "${prevStatus}" to "${nextStatus}". Orders only move forward through pending → processing → shipped → delivered.`
    );
  }
}

module.exports = {
  FORWARD_STATUSES,
  TERMINAL_STATUSES,
  assertForwardStatusTransition,
};
