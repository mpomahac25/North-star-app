import {
    estimateCartPrice,
    isValidTicketPrice
} from "./cartPricing.js";

export const CART_STORAGE_KEY = "rio_cart_items";
const CART_CHANGE_EVENT = "rio_cart_items_changed";

export function normalizeCartItem(item) {
    if (
        !item ||
        typeof item !== "object" ||
        item.screeningId == null ||
        item.movieId == null ||
        typeof item.movieTitle !== "string" ||
        !item.movieTitle.trim() ||
        !Array.isArray(item.seats) ||
        !Number.isSafeInteger(item.priceCents) ||
        item.priceCents < 0
    ) {
        return null;
    }

    const seats = [];
    const seatKeys = new Set();

    for (const seat of item.seats) {
        if (
            !Number.isSafeInteger(seat?.row) ||
            seat.row < 0 ||
            !Number.isSafeInteger(seat?.number) ||
            seat.number <= 0 ||
            (seat.row === 0 && seat.number > 10)
        ) {
            return null;
        }

        const ticketType = seat.ticketType ?? "adult";

        if (!["adult", "child"].includes(ticketType)) {
            return null;
        }

        const key = `${seat.row}:${seat.number}`;

        if (seatKeys.has(key)) return null;

        seatKeys.add(key);

        seats.push({
            row: seat.row,
            number: seat.number,
            ticketType
        });
    }

    if (seats.length === 0) return null;

    const unitPriceCents = isValidTicketPrice(item.unitPriceCents)
        ? item.unitPriceCents
        : null;

    return {
        id: String(item.id || `screening-${item.screeningId}`),
        screeningId: String(item.screeningId),
        movieId: String(item.movieId),
        movieTitle: item.movieTitle.trim(),
        posterUrl: typeof item.posterUrl === "string"
            ? item.posterUrl
            : null,
        theatre:
            typeof item.theatre === "string" && item.theatre.trim()
                ? item.theatre.trim()
                : "Rio Cinema",
        showtime: typeof item.showtime === "string"
            ? item.showtime
            : "",
        seats,
        unitPriceCents,
        priceCents: unitPriceCents !== null
            ? estimateCartPrice(seats, unitPriceCents)
            : item.priceCents
    };
}

export function normalizeCartItems(items) {
  const normalizedItems = [];
  let invalidItemsCount = 0;

  for (const item of items) {
    const normalizedItem = normalizeCartItem(item);
    if (normalizedItem) {
      normalizedItems.push(normalizedItem);
    } else {
      invalidItemsCount += 1;
    }
  }

  return { items: normalizedItems, invalidItemsCount };
}

export function loadCartItems() {
  try {
    const storedItems = window.sessionStorage.getItem(CART_STORAGE_KEY);
    if (!storedItems) {
      return {
        items: [],
        invalidItemsCount: 0,
        storageUnavailable: false,
      };
    }

    const parsedItems = JSON.parse(storedItems);
    if (!Array.isArray(parsedItems)) {
      return {
        items: [],
        invalidItemsCount: 0,
        storageUnavailable: true,
      };
    }

    return {
      ...normalizeCartItems(parsedItems),
      storageUnavailable: false,
    };
  } catch {
    return {
      items: [],
      invalidItemsCount: 0,
      storageUnavailable: true,
    };
  }
}

export function saveCartItems(items) {
  try {
    const { items: normalizedItems } = normalizeCartItems(items);
    window.sessionStorage.setItem(
      CART_STORAGE_KEY,
      JSON.stringify(normalizedItems),
    );
    window.dispatchEvent(new Event(CART_CHANGE_EVENT));
    return true;
  } catch {
    return false;
  }
}

export function getCartTicketCount() {
  return loadCartItems().items.reduce(
    (count, item) => count + item.seats.length,
    0,
  );
}

export function subscribeToCartChanges(onChange) {
  if (typeof window === "undefined") return () => {};

  const handleStorage = (event) => {
    if (event.key === CART_STORAGE_KEY || event.key === null) {
      onChange();
    }
  };

  window.addEventListener(CART_CHANGE_EVENT, onChange);
  window.addEventListener("storage", handleStorage);

  return () => {
    window.removeEventListener(CART_CHANGE_EVENT, onChange);
    window.removeEventListener("storage", handleStorage);
  };
}

export function addCartItem(items, item) {
  const normalizedItem = normalizeCartItem(item);
  if (!normalizedItem) {
    throw new Error("Cannot add invalid screening details to the cart.");
  }

  const existingIndex = items.findIndex(
    (existing) => existing.screeningId === normalizedItem.screeningId,
  );
  const nextItems = [...items];

  if (existingIndex === -1) {
    nextItems.push(normalizedItem);
  } else {
    nextItems[existingIndex] = normalizedItem;
  }

  return {
    items: nextItems,
    persisted: saveCartItems(nextItems),
  };
}
