export const CART_STORAGE_KEY = "rio_cart_items";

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

  const seats = item.seats.filter(
    (seat) =>
      Number.isSafeInteger(seat?.row) &&
      seat.row > 0 &&
      Number.isSafeInteger(seat?.number) &&
      seat.number > 0,
  );
  if (seats.length === 0) return null;

  return {
    id: String(item.id || `screening-${item.screeningId}`),
    screeningId: String(item.screeningId),
    movieId: String(item.movieId),
    movieTitle: item.movieTitle.trim(),
    posterUrl: typeof item.posterUrl === "string" ? item.posterUrl : null,
    theatre:
      typeof item.theatre === "string" && item.theatre.trim()
        ? item.theatre.trim()
        : "Rio Cinema",
    showtime: typeof item.showtime === "string" ? item.showtime : "",
    seats: seats.map(({ row, number }) => ({ row, number })),
    priceCents: item.priceCents,
  };
}

export function loadCartItems() {
  try {
    const storedItems = window.sessionStorage.getItem(CART_STORAGE_KEY);
    if (!storedItems) return { items: [], storageUnavailable: false };

    const parsedItems = JSON.parse(storedItems);
    if (!Array.isArray(parsedItems)) {
      return { items: [], storageUnavailable: true };
    }

    return {
      items: parsedItems.map(normalizeCartItem).filter(Boolean),
      storageUnavailable: false,
    };
  } catch {
    return { items: [], storageUnavailable: true };
  }
}

export function saveCartItems(items) {
  try {
    const normalizedItems = items.map(normalizeCartItem).filter(Boolean);
    window.sessionStorage.setItem(
      CART_STORAGE_KEY,
      JSON.stringify(normalizedItems),
    );
    return true;
  } catch {
    return false;
  }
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
