import React from "react";
import { Link } from "react-router-dom";
import { toast } from "react-toastify";

// Tracks active action toast state so rapid repeats update in place with a count.
const activeToastState = new Map();

/**
 * Show a single deduplicated toast for rapid user actions (e.g. cart / wishlist).
 * If a toast with the same `id` is already active, updates it in place and
 * resets its auto-close timer instead of stacking multiple notifications.
 */
export function showActionToast({
  id,
  message,
  type = "success",
  autoClose = 1000,
  actionLabel,
  actionTo,
}) {
  if (!id || !message) return;

  const isCurrentlyActive = toast.isActive(id);
  const prev = activeToastState.get(id);

  let count = 1;
  if (isCurrentlyActive && prev && prev.message === message && prev.type === type) {
    count = prev.count + 1;
  }

  activeToastState.set(id, { message, type, count });
  const displayMessage = count > 1 ? `${message} (×${count})` : message;

  const content =
    actionLabel && actionTo
      ? React.createElement(
          "div",
          { className: "flex items-center justify-between gap-3 w-full" },
          React.createElement("span", null, displayMessage),
          React.createElement(
            Link,
            {
              to: actionTo,
              onClick: () => toast.dismiss(id),
              className:
                "shrink-0 text-xs font-bold underline underline-offset-2 text-[#5B2D90] dark:text-purple-300 hover:opacity-80",
            },
            actionLabel
          )
        )
      : displayMessage;

  const options = {
    toastId: id,
    type,
    autoClose,
    pauseOnHover: Boolean(actionTo),
    onClose: () => {
      activeToastState.delete(id);
    },
  };

  if (isCurrentlyActive) {
    toast.update(id, {
      render: content,
      ...options,
    });
  } else {
    const toastFn = typeof toast[type] === "function" ? toast[type] : toast.success;
    toastFn(content, options);
  }
}
