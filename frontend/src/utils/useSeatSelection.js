import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
    fetchScreeningSeats,
    analyzeScreeningSeats,
} from "../api.js";
import {
    getSeatKey,
    getSelectedSeats,
    restoreAvailableSeats,
    validateSeatAvailability,
} from "./seatMapLayout.js";

async function fetchAvailability(screeningId, signal, ticketCount = 1) {
    const data = await fetchScreeningSeats(
        screeningId,
        ticketCount,
        signal,
    );

    return validateSeatAvailability(data, screeningId);
}

async function analyzeSelection(screeningId, seats, signal) {
    const data = await analyzeScreeningSeats(
        screeningId,
        seats,
        signal,
    );

    return validateSeatAvailability(data, screeningId);
}

async function restoreSelection(
    screeningId,
    availability,
    desiredSeats,
    signal,
) {
    const restored = restoreAvailableSeats(
        desiredSeats,
        availability,
    );

    const notice =
        restored.length < desiredSeats.length
            ? "Some previously selected seats are no longer available. Please review your selection."
            : "";

    const data = restored.length
        ? await analyzeSelection(screeningId, restored, signal)
        : availability;

    return { data, notice };
}

async function loadSelection(screeningId, desiredSeats, signal) {
    const availability = await fetchAvailability(
        screeningId,
        signal,
    );

    return restoreSelection(
        screeningId,
        availability,
        desiredSeats,
        signal,
    );
}

async function analyzeOrRefresh(screeningId, seats, signal) {
    try {
        return {
            data: await analyzeSelection(screeningId, seats, signal),
            notice: "",
        };
    } catch (error) {
        if (error.status !== 409) throw error;

        // Availability changed after the customer loaded the map.
        return loadSelection(screeningId, seats, signal);
    }
}

export function useSeatSelection(
    screeningId,
    pendingSeatSelectionRef,
) {
    const id = screeningId == null ? "" : String(screeningId);

    const [snapshot, setSnapshot] = useState(null);
    const [isLoadingSeats, setIsLoadingSeats] = useState(false);
    const [seatsError, setSeatsError] = useState("");
    const [seatNotice, setSeatNotice] = useState("");
    const [retryCount, setRetryCount] = useState(0);

    const activeRequest = useRef(null);

    const runRequest = useCallback(
        async (requestId, operation, clearSnapshot = false) => {
            activeRequest.current?.abort();

            const controller = new AbortController();
            activeRequest.current = controller;

            setIsLoadingSeats(true);
            setSeatsError("");
            setSeatNotice("");

            if (clearSnapshot) {
                setSnapshot(null);
            }

            try {
                const { data, notice } = await operation(
                    controller.signal,
                );

                if (controller.signal.aborted) return;

                setSnapshot(data);
                setSeatNotice(notice);

                if (
                    pendingSeatSelectionRef.current?.screeningId === requestId
                ) {
                    pendingSeatSelectionRef.current = null;
                }
            } catch (error) {
                if (controller.signal.aborted) return;

                setSnapshot(null);
                setSeatsError(
                    error.message || "Could not load seat availability.",
                );
            } finally {
                if (activeRequest.current === controller) {
                    activeRequest.current = null;
                    setIsLoadingSeats(false);
                }
            }
        },
        [pendingSeatSelectionRef],
    );

    useEffect(() => {
        if (!id) return;

        const pending = pendingSeatSelectionRef.current;

        const desiredSeats =
            pending?.screeningId === id ? pending.seats : [];

        void runRequest(
            id,
            (signal) => loadSelection(id, desiredSeats, signal),
            true,
        );

        return () => {
            activeRequest.current?.abort();
            activeRequest.current = null;
        };
    }, [id, retryCount, runRequest, pendingSeatSelectionRef]);

    const availability =
        id && String(snapshot?.screeningId) === id
            ? snapshot
            : null;

    const selectedSeats = useMemo(
        () => getSelectedSeats(availability),
        [availability],
    );

    const showSeatMap = Boolean(availability && !seatsError);

    const canSelectSeats =
        showSeatMap && !isLoadingSeats;

    function toggleSeat(seat) {
        if (
            !canSelectSeats ||
            activeRequest.current ||
            seat.status === "owner" ||
            seat.status === "occupied"
        ) {
            return;
        }

        const key = getSeatKey(seat.row, seat.number);

        const alreadySelected = selectedSeats.some(
            (item) => getSeatKey(item.row, item.number) === key,
        );

        const nextSelection = alreadySelected
            ? selectedSeats.filter(
                (item) => getSeatKey(item.row, item.number) !== key,
            )
            : [
                ...selectedSeats,
                { row: seat.row, number: seat.number },
            ];

        pendingSeatSelectionRef.current = {
            screeningId: id,
            seats: nextSelection,
        };

        return runRequest(
            id,
            (signal) => analyzeOrRefresh(id, nextSelection, signal),
        );
    }

    function suggestSeats(delta) {
        if (!canSelectSeats || activeRequest.current) return;

        const regularSeats = selectedSeats.filter(
            (seat) => seat.row !== 0,
        );

        const wheelchairSeats = selectedSeats.filter(
            (seat) => seat.row === 0,
        );

        const limit = Math.min(10, availability.capacity);

        if (regularSeats.length > limit) return;

        const targetCount = Math.max(
            0,
            Math.min(limit, regularSeats.length + delta),
        );

        if (targetCount === regularSeats.length) return;

        pendingSeatSelectionRef.current = {
            screeningId: id,
            seats: targetCount === 0
                ? wheelchairSeats
                : selectedSeats,
        };

        return runRequest(id, async (signal) => {
            if (targetCount === 0) {
                return analyzeOrRefresh(id, wheelchairSeats, signal);
            }

            const data = await fetchAvailability(
                id,
                signal,
                targetCount,
            );

            if (data.suggestedSeats.length !== targetCount) {
                const restored = await restoreSelection(
                    id,
                    data,
                    selectedSeats,
                    signal,
                );

                return {
                    ...restored,
                    notice: [
                        "No contiguous block of that size is available. You can select seats manually.",
                        restored.notice,
                    ].filter(Boolean).join(" "),
                };
            }

            const nextSelection = [
                ...wheelchairSeats,
                ...data.suggestedSeats,
            ];

            return analyzeOrRefresh(
                id,
                nextSelection,
                signal,
            );
        });
    }

    function retrySeats() {
        setRetryCount((count) => count + 1);
    }

    return {
        availability,
        selectedSeats,
        isLoadingSeats,
        seatsError,
        seatNotice,
        showSeatMap,
        canSelectSeats,
        toggleSeat,
        suggestSeats,
        retrySeats,
    };
}