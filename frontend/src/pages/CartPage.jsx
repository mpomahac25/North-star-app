import { useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  MapPin,
  Pencil,
  Ticket,
  Trash2,
} from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import {
  loadCartItems,
  normalizeCartItem,
  saveCartItems,
} from "../utils/cartStorage";
import "./CartPage.css";

const SERVICE_FEE_CENTS = 99;
const euro = new Intl.NumberFormat("fi-FI", {
  style: "currency",
  currency: "EUR",
});

function formatCurrency(cents) {
  return euro.format(cents / 100);
}

function formatSeats(seats) {
  const groupedSeats = new Map();
  for (const seat of seats) {
    const rowSeats = groupedSeats.get(seat.row) || [];
    rowSeats.push(seat.number);
    groupedSeats.set(seat.row, rowSeats);
  }

  return [...groupedSeats.entries()]
    .map(([row, numbers]) => `Row ${row} · Seats ${numbers.join(", ")}`)
    .join(" · ");
}

function CartItem({ item, onRemove }) {
  return (
    <article className="cart-item">
      {item.posterUrl ? (
        <img
          className="cart-item-poster"
          src={item.posterUrl}
          alt={`${item.movieTitle} poster`}
        />
      ) : (
        <div
          className="cart-item-poster cart-item-poster-placeholder"
          aria-hidden="true"
        />
      )}
      <div className="cart-item-details">
        <div className="cart-item-heading">
          <h2>{item.movieTitle}</h2>
          <span className="cart-item-price">
            {formatCurrency(item.priceCents)}
          </span>
        </div>
        <p className="cart-item-meta">
          <MapPin aria-hidden="true" size={13} />
          {item.theatre}
          {item.showtime && (
            <>
              <span aria-hidden="true">·</span>
              {item.showtime}
            </>
          )}
        </p>
        <p className="cart-item-seats">
          {formatSeats(item.seats)} · {item.seats.length} tickets
        </p>
        <div className="cart-item-actions">
          <Link
            className="cart-text-link"
            to={`/seats/${encodeURIComponent(item.movieId)}?screeningId=${encodeURIComponent(item.screeningId)}`}
          >
            <Pencil aria-hidden="true" size={13} />
            Edit seats
          </Link>
          <button
            className="cart-remove-button"
            onClick={() => onRemove(item.id)}
            type="button"
          >
            <Trash2 aria-hidden="true" size={13} />
            Remove
          </button>
        </div>
      </div>
    </article>
  );
}

function CheckoutPanel({ totalCents }) {
  return (
    <section
      className="cart-panel checkout-panel"
      aria-labelledby="checkout-title"
    >
      <h2 id="checkout-title">Ready for the big screen?</h2>
      <p className="checkout-description">
        Review your bookings and continue to checkout.
      </p>
      <div className="checkout-total">
        <span>Total</span>
        <strong>{formatCurrency(totalCents)}</strong>
      </div>
      <button
        className="checkout-button"
        disabled
        title="Checkout is not available yet."
        type="button"
      >
        Proceed to checkout
        <ArrowRight aria-hidden="true" size={16} />
      </button>
      <p className="checkout-unavailable" role="status">
        Checkout is not available yet.
      </p>
    </section>
  );
}

export default function CartPage() {
  const location = useLocation();
  const [storedCart] = useState(loadCartItems);
  const [items, setItems] = useState(() => {
    const routeItems = location.state?.cartItems;
    if (Array.isArray(routeItems)) {
      return routeItems.map(normalizeCartItem).filter(Boolean);
    }
    return storedCart.items;
  });
  const [storageWarning, setStorageWarning] = useState(
    Boolean(
      location.state?.cartStorageUnavailable || storedCart.storageUnavailable,
    ),
  );

  const ticketCount = items.reduce(
    (count, item) => count + item.seats.length,
    0,
  );
  const subtotalCents = items.reduce(
    (total, item) => total + item.priceCents,
    0,
  );
  const serviceFeeCents = items.length ? SERVICE_FEE_CENTS : 0;
  const totalCents = subtotalCents + serviceFeeCents;

  function removeItem(itemId) {
    const nextItems = items.filter((item) => item.id !== itemId);
    setItems(nextItems);
    if (!saveCartItems(nextItems)) {
      setStorageWarning(true);
    }
  }

  return (
    <div className="cart-page">
      <header className="cart-page-header">
        <div>
          <h1>Shopping cart</h1>
          <p>
            {items.length} {items.length === 1 ? "booking" : "bookings"} ·{" "}
            {ticketCount} {ticketCount === 1 ? "ticket" : "tickets"}
          </p>
        </div>
        <Link className="cart-explore-link" to="/explore">
          Continue exploring
          <ArrowUpRight aria-hidden="true" size={16} />
        </Link>
      </header>

      {storageWarning && (
        <p className="cart-storage-warning" role="status">
          This cart is available only until you leave this page because browser
          storage is unavailable.
        </p>
      )}

      {items.length ? (
        <div className="cart-layout">
          <div className="cart-bookings-column">
            <section className="cart-items" aria-label="Your bookings">
              {items.map((item) => (
                <CartItem item={item} key={item.id} onRemove={removeItem} />
              ))}
            </section>

            <section
              className="cart-panel order-summary"
              aria-labelledby="order-summary-title"
            >
              <h2 id="order-summary-title">Order summary</h2>
              <dl className="order-summary-lines">
                <div>
                  <dt>Subtotal</dt>
                  <dd>{formatCurrency(subtotalCents)}</dd>
                </div>
                <div>
                  <dt>Service fee</dt>
                  <dd>{formatCurrency(serviceFeeCents)}</dd>
                </div>
                <div className="order-total">
                  <dt>Total</dt>
                  <dd>{formatCurrency(totalCents)}</dd>
                </div>
              </dl>
            </section>

            <p className="cart-reminder">
              <Ticket aria-hidden="true" size={14} />
              Review your dates and seats before completing payment.
            </p>
          </div>

          <CheckoutPanel totalCents={totalCents} />
        </div>
      ) : (
        <section className="cart-empty cart-panel" aria-live="polite">
          <CalendarDays aria-hidden="true" size={32} />
          <h2>Your cart is empty</h2>
          <p>Explore movies and choose a screening to book your seats.</p>
          <Link className="cart-empty-button" to="/explore">
            Explore movies
          </Link>
        </section>
      )}

      <footer className="cart-footer">
        <span>Rio Cinema</span>
        <span>Made for the big screen.</span>
      </footer>
    </div>
  );
}
