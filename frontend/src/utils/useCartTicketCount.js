import { useSyncExternalStore } from "react";
import { getCartTicketCount, subscribeToCartChanges } from "./cartStorage";

export function useCartTicketCount() {
  return useSyncExternalStore(
    subscribeToCartChanges,
    getCartTicketCount,
    () => 0,
  );
}
