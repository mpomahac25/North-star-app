import "./Footer.css";

export default function Footer({ className = "" }) {
    const footerClassName = className ? `app-footer ${className}` : "app-footer";

    return (
        <footer className={footerClassName}>
            <span>Rio Cinema</span>
            <span>Made for the big screen.</span>
        </footer>
    );
}
