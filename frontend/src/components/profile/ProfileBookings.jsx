import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Clock3 } from "lucide-react";
import { cancelBooking, changeBookingSeats, fetchCustomerBookings, fetchScreeningSeats } from "../../api";
import { loadPreparedCart } from "../../utils/cartBookingStorage";
import { buildSeatChange, getBookingActions, getBookingDeadline, getSeatOptions } from "../../utils/profileBookings";
import { formatSeatLabel, formatSeatSummary, getSeatKey, validateSeatAvailability } from "../../utils/seatMapLayout";
import TicketActions from "../TicketActions";
import "./ProfileBookings.css";

const STATUS_LABELS = {
    held: "Seats held",
    reserved: "Reserved - unpaid",
    pending_payment: "Payment pending",
    paid: "Paid",
    cancelled: "Cancelled",
    failed: "Payment failed",
    expired: "Expired",
};

const currencyFormatter = new Intl.NumberFormat("fi-FI", {
    style: "currency",
    currency: "EUR",
});

function formatDate(value) {
    const date = new Date(value);
    return date.toLocaleString("fi-FI", {
        timeZone: "Europe/Helsinki",
    });
}

function seatLabel(seat) {
    return seat.row === 0
        ? `Wheelchair ${formatSeatLabel(seat)}`
        : `Row ${seat.row}, seat ${formatSeatLabel(seat)}`;
}

function SeatEditor({ booking, busy, onSave, onClose }) {
    const [selections, setSelections] = useState(() =>
        booking.tickets.map((ticket) => getSeatKey(ticket.row, ticket.number)),
    );
    const [options, setOptions] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [reload, setReload] = useState(0);

    useEffect(() => {
        const controller = new AbortController();

        async function loadSeats() {
            try {
                const response = await fetchScreeningSeats(booking.screeningId, 1, controller.signal);
                const availability = validateSeatAvailability(response, booking.screeningId);

                if (!controller.signal.aborted) {
                    setOptions(getSeatOptions(availability, booking.tickets));
                }
            } catch (requestError) {
                if (!controller.signal.aborted) {
                    setError(requestError.message || "Could not load available seats.");
                }
            } finally {
                if (!controller.signal.aborted) {
                    setLoading(false);
                }
            }
        }

        void loadSeats();
        return () => controller.abort();
    }, [booking, reload]);

    const changes = buildSeatChange(booking.tickets, selections, options);
    const changed = booking.tickets.some((ticket, index) =>
        getSeatKey(ticket.row, ticket.number) !== selections[index],
    );

    function refreshSeats() {
        setError("");
        setLoading(true);
        setReload((value) => value + 1);
    }

    return (
        <form className="profile-seat-editor" onSubmit={(event) => {
            event.preventDefault();
            if (changes && changed && !busy && !loading && !error) {
                void onSave(changes);
            }
        }}>
            <h4>Change seats</h4>
            <div className="profile-booking-note">
                Keep the same number of tickets. Your ticket types and prices will not change.
            </div>
            {loading && <div role="status">Loading available seats...</div>}
            {error && <div role="alert" className="profile-booking-error">{error}</div>}
            {!loading && !error && booking.tickets.map((ticket, index) => (
                <label key={ticket.reservationId} className="profile-seat-field">
                    <span>Ticket {index + 1} ({ticket.ticketType}) - {seatLabel(ticket)}</span>
                    <select
                        value={selections[index]}
                        disabled={busy}
                        onChange={(event) => {
                            const key = event.target.value;
                            setSelections((previous) => previous.map((value, position) =>
                                position === index ? key : value,
                            ));
                        }}
                    >
                        {!options.some((seat) => getSeatKey(seat.row, seat.number) === selections[index]) && (
                            <option value={selections[index]} disabled>Choose an available seat</option>
                        )}
                        {options.map((seat) => (
                            <option key={getSeatKey(seat.row, seat.number)} value={getSeatKey(seat.row, seat.number)}>
                                {seatLabel(seat)}
                            </option>
                        ))}
                    </select>
                </label>
            ))}
            {!loading && !error && !changes && (
                <div className="profile-booking-note">Choose a different available seat for each ticket.</div>
            )}
            <div className="profile-booking-actions">
                <button type="submit" disabled={busy || loading || Boolean(error) || !changes || !changed}>Save seats</button>
                <button type="button" disabled={busy || loading} onClick={refreshSeats}>Refresh seats</button>
                <button type="button" disabled={busy} onClick={onClose}>Close</button>
            </div>
        </form>
    );
}

function BookingCard({ booking, actions, busy, onCancel, onChangeSeats }) {
    const [editing, setEditing] = useState(false);
    const [confirmCancellation, setConfirmCancellation] = useState(false);
    const [showTickets, setShowTickets] = useState(false);
    const deadline = getBookingDeadline(booking);

    return (
        <article className="profile-booking-card" aria-label={`Booking ${booking.bookingId}`}>
            <div className="profile-booking-header">
                <div>
                    <h4>{booking.movieTitle}</h4>
                    <div className="profile-booking-note">Booking #{booking.bookingId}</div>
                </div>
                <span className={`profile-booking-status status-${booking.status}`}>
                    {STATUS_LABELS[booking.status] || booking.status}
                </span>
            </div>
            <div className="profile-booking-note">
                {booking.theatreName} &middot; {booking.roomName} &middot; {formatDate(booking.screeningStartTime)}
            </div>
            <div className="profile-booking-details">
                <span>{formatSeatSummary(booking.tickets)}</span>
                <strong>{currencyFormatter.format(booking.amountCents / 100)}</strong>
            </div>
            {booking.tickets.map((ticket) => (
                <div key={ticket.reservationId} className="profile-booking-note">
                    {seatLabel(ticket)} - {ticket.ticketType}
                    {ticket.discountType && ` (${ticket.discountType} discount)`}
                    {" - "}{currencyFormatter.format(ticket.priceCents / 100)}
                </div>
            ))}
            {Number.isFinite(deadline) && actions.active && (
                <div className="profile-booking-note">
                    {booking.status === "pending_payment" ? "Payment deadline: " : "Pay before: "}
                    {formatDate(deadline)}
                </div>
            )}
            {booking.status === "pending_payment" && !actions.paymentUrl && (
                <div className="profile-booking-note">
                    Payment is being resolved. Use the original checkout or contact the cinema with your booking reference.
                </div>
            )}
            <div className="profile-booking-actions">
                {actions.paymentUrl && !busy && (
                    <Link to={actions.paymentUrl}>{actions.paymentLabel}</Link>
                )}
                {booking.status === "paid" && (
                    <button type="button" disabled={busy} aria-expanded={showTickets}
                        onClick={() => setShowTickets((value) => !value)}>
                        {showTickets ? "Hide ticket options" : "Download or resend tickets"}
                    </button>
                )}
                {actions.canChangeSeats && (
                    <button type="button" disabled={busy} onClick={() => {
                        setEditing((value) => !value);
                        setConfirmCancellation(false);
                    }}>Change seats</button>
                )}
                {actions.canCancel && (
                    <button type="button" disabled={busy} onClick={() => {
                        setConfirmCancellation(true);
                        setEditing(false);
                    }}>Cancel reservation</button>
                )}
            </div>
            {booking.status === "paid" && showTickets && (
                <TicketActions bookingId={booking.bookingId}
                    revisionKey={booking.tickets.map(ticket => ticket.reservationId).join(",")} />
            )}
            {confirmCancellation && actions.canCancel && (
                <div className="profile-seat-editor">
                    <div>Cancel this unpaid reservation and release its seats?</div>
                    <div className="profile-booking-actions">
                        <button type="button" disabled={busy} onClick={() => void onCancel(booking.bookingId)}>
                            Confirm cancellation
                        </button>
                        <button type="button" disabled={busy} onClick={() => setConfirmCancellation(false)}>Keep reservation</button>
                    </div>
                </div>
            )}
            {editing && actions.canChangeSeats && (
                <SeatEditor
                    booking={booking}
                    busy={busy}
                    onClose={() => setEditing(false)}
                    onSave={async (seats) => {
                        if (await onChangeSeats(booking.bookingId, seats)) {
                            setEditing(false);
                        }
                    }}
                />
            )}
        </article>
    );
}

export default function ProfileBookings({ user }) {
    const [bookings, setBookings] = useState([]);
    const [prepared, setPrepared] = useState(loadPreparedCart);
    const [now, setNow] = useState(Date.now);
    const [loading, setLoading] = useState(true);
    const [reload, setReload] = useState(0);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const busyRef = useRef(false);

    useEffect(() => {
        const timer = window.setInterval(() => setNow(Date.now()), 30000);
        return () => window.clearInterval(timer);
    }, []);

    useEffect(() => {
        const controller = new AbortController();

        async function loadBookings() {
            try {
                const response = await fetchCustomerBookings(controller.signal);
                if (!Array.isArray(response.bookings)) {
                    throw new Error("Invalid booking history response.");
                }
                if (!controller.signal.aborted) {
                    setBookings(response.bookings);
                    setPrepared(loadPreparedCart());
                    setNow(Date.now());
                }
            } catch (requestError) {
                if (!controller.signal.aborted) {
                    setError(requestError.message || "Could not load your bookings.");
                }
            } finally {
                if (!controller.signal.aborted) {
                    setLoading(false);
                }
            }
        }

        void loadBookings();
        return () => controller.abort();
    }, [reload]);

    function refreshBookings() {
        setError("");
        setLoading(true);
        setReload((value) => value + 1);
    }

    async function performMutation(action, successMessage) {
        if (busyRef.current) return false;

        busyRef.current = true;
        setBusy(true);
        setError("");
        setNotice("");

        try {
            await action();
            setNotice(successMessage);
            refreshBookings();
            return true;
        } catch (requestError) {
            setError(requestError.message || "Could not update your reservation. Please retry.");
            return false;
        } finally {
            setBusy(false);
            busyRef.current = false;
        }
    }

    const ownPreparation = prepared?.customerKey === `user:${user.id ?? user.email}`
        ? prepared : null;
    const entries = bookings.map((booking) => ({
        booking,
        actions: getBookingActions(booking, now, ownPreparation, bookings),
    }));

    function renderGroup(title, active, emptyMessage) {
        const matching = entries.filter((entry) => entry.actions.active === active);
        return (
            <div className="profile-ticket-group">
                <h3>{title}</h3>
                {matching.length === 0 && !loading && <p>{emptyMessage}</p>}
                {matching.map(({ booking, actions }) => (
                    <BookingCard
                        key={booking.bookingId}
                        booking={booking}
                        actions={actions}
                        busy={busy || loading}
                        onCancel={(id) => performMutation(() => cancelBooking(id), "Reservation cancelled.")}
                        onChangeSeats={(id, seats) => performMutation(() => changeBookingSeats(id, seats), "Seats updated.")}
                    />
                ))}
            </div>
        );
    }

    return (
        <section className="profile-panel profile-tickets" id="profile-tickets" aria-labelledby="profile-tickets-heading">
            <div className="profile-panel-heading profile-tickets-heading">
                <div>
                    <h2 id="profile-tickets-heading">My tickets</h2>
                    <p>Upcoming reservations and your latest 100 bookings.</p>
                </div>
                <Clock3 aria-hidden="true" size={18} />
            </div>
            <div className="profile-booking-actions profile-booking-toolbar">
                <button type="button" disabled={loading || busy} onClick={refreshBookings}>Refresh bookings</button>
            </div>
            {loading && <div role="status" className="profile-booking-note">Loading your bookings...</div>}
            {error && <div role="alert" className="profile-booking-error">{error}</div>}
            {notice && <div role="status" className="profile-booking-note">{notice}</div>}
            {(!error || bookings.length > 0) && (
                <>
                    {renderGroup("Active reservations", true, "No active reservations.")}
                    {renderGroup("Past bookings", false, "No past bookings.")}
                </>
            )}
        </section>
    );
}
