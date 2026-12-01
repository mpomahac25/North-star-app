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
import { Link } from "react-router-dom";
import "./CartPage.css";

const INITIAL_CART_ITEMS = [
  {
    id: "shang-chi",
    movieId: 1,
    title: "Shang-Chi",
    poster:
      "https://m.media-amazon.com/images/M/MV5BNTliYjlkNDQtMjFlNS00NjgzLWFmMWEtYmM2Mzc2Zjg3ZjEyXkEyXkFqcGdeQXVyMTkxNjUyNQ@@._V1_SX300.jpg",
    cinema: "Oulu Cinema",
    date: "09 Dec 2026",
    time: "19:00",
    seats: ["M6", "N6"],
    price: 47.99,
  },
  {
    id: "black-panther",
    movieId: 2,
    title: "Black Panther",
    poster:
      "https://m.media-amazon.com/images/M/MV5BMTg1MTY2MjYzNV5BMl5BanBnXkFtZTgwMTc4NTMwNDI@._V1_SX300.jpg",
    cinema: "Oulu Cinema",
    date: "09 Dec 2026",
    time: "19:00",
    seats: ["P7", "P8"],
    price: 47.99,
  },
];

const SERVICE_FEE = 0.99;
const euro = new Intl.NumberFormat("fi-FI", {
  style: "currency",
  currency: "EUR",
});

function CartItem({ item, onRemove }) {
  return (
    <article className="cart-item">
      <img className="cart-item-poster" src={item.poster} alt="" />
      <div className="cart-item-details">
        <div className="cart-item-heading">
          <h2>{item.title}</h2>
          <span className="cart-item-price">{euro.format(item.price)}</span>
        </div>
        <p className="cart-item-meta">
          <MapPin aria-hidden="true" size={13} />
          {item.cinema}
          <span aria-hidden="true">·</span>
          {item.date} · {item.time}
        </p>
        <p className="cart-item-seats">
          Seats {item.seats.join(", ")} · {item.seats.length} tickets
        </p>
        <div className="cart-item-actions">
          <Link className="cart-text-link" to={`/seats/${item.movieId}`}>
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

function CheckoutPanel({ total }) {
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
        <strong>{euro.format(total)}</strong>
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
  const [items, setItems] = useState(INITIAL_CART_ITEMS);
  const ticketCount = items.reduce(
    (count, item) => count + item.seats.length,
    0,
  );
  const subtotal = items.reduce((total, item) => total + item.price, 0);
  const total = subtotal + (items.length ? SERVICE_FEE : 0);

  function removeItem(itemId) {
    setItems((currentItems) =>
      currentItems.filter((item) => item.id !== itemId),
    );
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
                  <dd>{euro.format(subtotal)}</dd>
                </div>
                <div>
                  <dt>Service fee</dt>
                  <dd>{euro.format(items.length ? SERVICE_FEE : 0)}</dd>
                </div>
                <div className="order-total">
                  <dt>Total</dt>
                  <dd>{euro.format(total)}</dd>
                </div>
              </dl>
            </section>

            <p className="cart-reminder">
              <Ticket aria-hidden="true" size={14} />
              Review your dates and seats before completing payment.
            </p>
          </div>

          <CheckoutPanel total={total} />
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
