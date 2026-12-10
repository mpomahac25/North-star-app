import { useEffect, useRef, useState } from "react";
import { apiRequest } from "../api";
import "./TicketActions.css";

const STATUS_MESSAGES = {
    idle: "Your tickets are available to download or request by email.",
    pending: "Your ticket email is being prepared.",
    sending: "Your ticket email is being sent.",
    sent: "Your ticket email has been sent. Check your spam folder if needed.",
    failed: "Your booking is confirmed, but the ticket email could not be sent.",
};

export default function TicketActions({ paymentGroupId, bookingId, guestBookings, revisionKey }) {
    const [delivery, setDelivery] = useState(null);
    const [email, setEmail] = useState("");
    const [error, setError] = useState("");
    const [statusError, setStatusError] = useState("");
    const [busy, setBusy] = useState(false);
    const busyRef = useRef(false);
    const serializedRequest = JSON.stringify(paymentGroupId
        ? { paymentGroupId, bookings: guestBookings }
        : { bookingId });

    useEffect(() => {
        const controller = new AbortController();
        let timer;

        async function poll() {
            try {
                const result = await apiRequest("/api/tickets/status", {
                    method: "POST",
                    body: serializedRequest,
                    signal: controller.signal,
                });
                if (!controller.signal.aborted) {
                    setDelivery(result);
                    setStatusError("");
                }
            } catch (requestError) {
                if (!controller.signal.aborted) {
                    setStatusError(requestError.message || "Could not check the ticket delivery status.");
                }
            } finally {
                if (!controller.signal.aborted) timer = window.setTimeout(poll, 3000);
            }
        }
        void poll();
        return () => {
            controller.abort();
            window.clearTimeout(timer);
        };
    }, [serializedRequest, revisionKey]);

    async function perform(action) {
        if (busyRef.current) return;
        busyRef.current = true;
        setBusy(true);
        setError("");
        try {
            await action();
        } catch (requestError) {
            setError(requestError.message || "The ticket request failed. Please try again.");
        } finally {
            setBusy(false);
            busyRef.current = false;
        }
    }

    function download() {
        return perform(async () => {
            const response = await fetch("/api/tickets/download", {
                method: "POST",
                credentials: "same-origin",
                headers: { "Content-Type": "application/json" },
                body: serializedRequest,
            });
            if (!response.ok) {
                const data = await response.json().catch(() => ({}));
                throw new Error(data.error?.message || "Could not download your tickets.");
            }
            const blob = await response.blob();
            const url = URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = url;
            link.download = `rio-tickets-${delivery.paymentGroupId}.pdf`;
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        });
    }

    function resend(event) {
        event.preventDefault();
        return perform(async () => {
            const input = JSON.parse(serializedRequest);
            if (delivery.canChangeEmail && email.trim()) input.email = email.trim();
            const result = await apiRequest("/api/tickets/resend", {
                method: "POST",
                body: JSON.stringify(input),
            });
            setDelivery(result);
            setEmail("");
        });
    }

    const active = ["pending", "sending"].includes(delivery?.status);
    return (
        <section className="ticket-delivery" aria-label="Purchased tickets">
            <div role="status" className="ticket-delivery-notice">
                {delivery ? STATUS_MESSAGES[delivery.status] : "Checking ticket availability..."}
                {delivery?.recipient && <div>Recipient: {delivery.recipient}</div>}
                {active && delivery.attempts > 0 && <div>Delivery attempt {delivery.attempts} of 5.</div>}
            </div>
            {statusError && <p role="alert" className="ticket-delivery-error">{statusError}</p>}
            {error && <p role="alert" className="ticket-delivery-error">{error}</p>}
            <form onSubmit={resend}>
                {delivery?.canChangeEmail && (
                    <label className="ticket-recipient">
                        Send to a different email (optional)
                        <input type="email" autoComplete="email" maxLength={254}
                            value={email} onChange={(event) => setEmail(event.target.value)} />
                    </label>
                )}
                <div className="ticket-delivery-actions">
                    <button type="button" disabled={busy || !delivery?.ready} onClick={() => void download()}>
                        Download tickets (PDF)
                    </button>
                    <button type="submit" disabled={busy || !delivery?.ready || active || delivery.retryAfter > 0}>
                        {delivery?.retryAfter > 0 ? `Resend tickets (${delivery.retryAfter}s)` : "Resend tickets"}
                    </button>
                </div>
            </form>
        </section>
    );
}
