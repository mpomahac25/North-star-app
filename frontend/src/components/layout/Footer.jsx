import { Link } from "react-router-dom";
import "./Footer.css";

export default function Footer({ className = "" }) {
    const footerClassName = className ? `app-footer ${className}` : "app-footer";

    return (
        <footer className={footerClassName}>
            <span>Rio Cinema</span>
            <Link to="/privacy-policy" className="app-footer-link">
                Privacy Policy
            </Link>
            <span>Made for the big screen.</span>
        </footer>
    );
}
