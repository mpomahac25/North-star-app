import "./PrivacyPolicyPage.css";

export default function PrivacyPolicyPage() {
    return (
        <article className="privacy-policy-page">
            <header className="privacy-policy-header">
                <h1>Privacy Policy for Rio Theaters</h1>
                <p className="privacy-policy-updated">
                    Last updated: <time dateTime="2026-12-07">December 7, 2026</time>
                </p>
            </header>

            <div className="privacy-policy-content">
                <p>
                    Rio Theaters is a web application for browsing movies and
                    screenings, reserving cinema seats, and purchasing cinema
                    tickets. This Privacy Policy explains what personal data is
                    collected, why it is collected, how it is used, and what
                    rights you have.
                </p>

                <p>
                    The application is developed as part of a university project
                    at Oulu University of Applied Sciences (OAMK). It is intended
                    for educational, development, testing and demonstration
                    purposes and does not represent an operational cinema
                    business. Payment functionality operates in a test
                    environment and does not process real payments.
                </p>

                <section>
                    <h2>1. Data Controllers</h2>

                    <p>
                        The joint data controllers for this service are the
                        following members of the development team:
                    </p>

                    <ul>
                        <li>Marko Pomahač</li>
                        <li>Anas El-Maoui Daher</li>
                        <li>Vadym Golovnyi</li>
                    </ul>

                    <p>
                        The data controllers share responsibility for personal
                        data processing and use the following common contact
                        point for privacy-related enquiries and requests:
                    </p>

                    <p>
                        <strong>Location:</strong> Finland
                        <br />
                        <strong>Contact email:</strong>{" "}
                        <a href="mailto:riotheaters@gmail.com">
                            riotheaters@gmail.com
                        </a>
                    </p>
                </section>

                <section>
                    <h2>2. What Data Is Collected</h2>

                    <p>
                        Rio Theaters may collect and process the following
                        information:
                    </p>

                    <h3>Account information</h3>

                    <ul>
                        <li>Internal account identifier</li>
                        <li>Email address</li>
                        <li>Username</li>
                        <li>Display name, if provided</li>
                        <li>
                            Password in securely hashed form, when using
                            password-based authentication
                        </li>
                        <li>Email verification status</li>
                        <li>Account creation date</li>
                        <li>Account role and permissions</li>
                        <li>
                            Pending email address when requesting an email
                            address change
                        </li>
                    </ul>

                    <h3>Google account information</h3>

                    <p>
                        If you choose to sign in using Google, Rio Theaters
                        receives and uses the following information from your
                        Google account:
                    </p>

                    <ul>
                        <li>Unique Google account identifier</li>
                        <li>Email address</li>
                        <li>Email verification status</li>
                        <li>Display name, if available</li>
                    </ul>

                    <p>
                        This information is used to create, identify and
                        authenticate your Rio Theaters account.
                    </p>

                    <p>
                        Rio Theaters does not store your Google account password
                        or retain your Google Sign-In access or refresh tokens
                        for ongoing access to your Google account. It does not
                        access your personal Gmail messages, contacts, files or
                        other unrelated Google services.
                    </p>

                    <h3>Booking and reservation information</h3>

                    <ul>
                        <li>Account identifier for registered users</li>
                        <li>Contact email address</li>
                        <li>Selected movies and screenings</li>
                        <li>Selected cinema seats</li>
                        <li>Ticket types and applicable discounts</li>
                        <li>Booking and reservation prices</li>
                        <li>Booking and reservation status</li>
                        <li>
                            Booking creation, expiration and completion dates
                        </li>
                    </ul>

                    <p>
                        Guest bookings may be associated with an email address
                        without requiring the creation of a user account.
                    </p>

                    <h3>Payment information</h3>

                    <ul>
                        <li>Transaction amounts and currency</li>
                        <li>Payment status</li>
                        <li>
                            Payment creation, expiration and completion dates
                        </li>
                        <li>Booking and payment reference identifiers</li>
                        <li>Stripe Checkout Session and payment identifiers</li>
                        <li>
                            Information necessary to create, reconcile and verify
                            payment transactions
                        </li>
                    </ul>

                    <p>
                        Payment card information is entered directly into
                        Stripe's hosted payment interface. Rio Theaters does not
                        directly collect or store payment card numbers, card
                        security codes or card expiration dates.
                    </p>

                    <h3>Technical information</h3>

                    <ul>
                        <li>Application error logs</li>
                        <li>Security-related and diagnostic information</li>
                        <li>
                            Dates and times associated with application operations
                        </li>
                    </ul>

                    <p>
                        Standard infrastructure and server logs may also contain
                        technical information such as IP addresses and browser
                        or device information.
                    </p>

                    <h3>Session and login information</h3>

                    <ul>
                        <li>Login and authentication cookies</li>
                        <li>
                            Session identifiers needed to keep you logged in
                        </li>
                        <li>
                            Temporary information required to securely complete
                            Google Sign-In
                        </li>
                        <li>
                            Hashed email verification and email change
                            confirmation tokens
                        </li>
                        <li>Hashed guest booking access tokens</li>
                    </ul>

                    <h3>Browser storage</h3>

                    <p>
                        Rio Theaters uses temporary browser session storage to
                        retain information necessary for the booking and checkout
                        process, including selected tickets, contact information,
                        booking references, guest booking access tokens and
                        payment references.
                    </p>
                </section>

                <section>
                    <h2>3. Why This Data Is Collected</h2>

                    <p>The data is collected for the following purposes:</p>

                    <ul>
                        <li>To allow users to create and use accounts.</li>
                        <li>
                            To authenticate users through password-based login
                            or Google Sign-In.
                        </li>
                        <li>
                            To verify email addresses and reduce malicious
                            account creation.
                        </li>
                        <li>
                            To allow users to manage their account information.
                        </li>
                        <li>
                            To allow users to select, reserve and purchase cinema
                            seats within the simulated booking system.
                        </li>
                        <li>
                            To manage bookings and prevent duplicate seat
                            reservations.
                        </li>
                        <li>
                            To calculate ticket prices and applicable discounts.
                        </li>
                        <li>
                            To maintain booking and purchase history for
                            registered users.
                        </li>
                        <li>To process and verify simulated payment transactions.</li>
                        <li>To maintain login sessions.</li>
                        <li>
                            To develop, test and demonstrate the application's
                            functionality.
                        </li>
                        <li>To keep the service secure.</li>
                        <li>To diagnose bugs, errors and server issues.</li>
                        <li>To prevent abuse of the service.</li>
                    </ul>

                    <p>
                        Providing certain personal information is necessary to
                        use account, booking and payment functionality. Users
                        may browse publicly available movie and screening
                        information without creating an account.
                    </p>
                </section>

                <section>
                    <h2>4. Legal Basis for Processing</h2>

                    <p>
                        Personal data is processed on the following legal bases
                        under the General Data Protection Regulation (GDPR):
                    </p>

                    <ul>
                        <li>
                            <strong>Legitimate interests (Article 6(1)(f)):</strong>{" "}
                            Developing, testing, demonstrating, operating,
                            maintaining and securing the application for
                            educational purposes.
                        </li>
                        <li>
                            <strong>Legal obligations (Article 6(1)(c)):</strong>{" "}
                            Compliance with applicable legal obligations, where
                            necessary.
                        </li>
                    </ul>

                    <p>
                        Personal data is processed only to the extent necessary
                        for the stated purposes. The application is not operated
                        for commercial purposes.
                    </p>
                </section>

                <section>
                    <h2>5. Cookies and Browser Storage</h2>

                    <p>
                        Rio Theaters uses necessary cookies and browser session
                        storage to provide its functionality.
                    </p>

                    <p>Cookies are used for:</p>

                    <ul>
                        <li>Maintaining login sessions.</li>
                        <li>Remembering that a user is authenticated.</li>
                        <li>Securely completing Google Sign-In.</li>
                        <li>Authentication and session management.</li>
                    </ul>

                    <p>Browser session storage is used for:</p>

                    <ul>
                        <li>
                            Maintaining selected tickets and shopping cart
                            contents.
                        </li>
                        <li>Retaining booking and checkout information.</li>
                        <li>
                            Maintaining access to guest bookings during the
                            checkout process.
                        </li>
                        <li>
                            Preventing inconsistencies during booking and
                            payment processing.
                        </li>
                    </ul>

                    <p>
                        Rio Theaters does not directly set analytics cookies,
                        advertising cookies or behavioral tracking cookies.
                    </p>

                    <p>
                        Third-party services may use their own cookies when you
                        interact with their websites or services.
                    </p>
                </section>

                <section>
                    <h2>6. Analytics and Tracking</h2>

                    <p>
                        Rio Theaters does not currently integrate dedicated
                        analytics or advertising tracking services.
                    </p>

                    <p>The application does not directly use:</p>

                    <ul>
                        <li>Google Analytics</li>
                        <li>Advertising trackers</li>
                        <li>Marketing trackers</li>
                        <li>Third-party behavioral tracking scripts</li>
                    </ul>

                    <p>
                        Application and infrastructure logs may be used for
                        operational, diagnostic and security purposes.
                    </p>

                    <p>
                        External resources and third-party services may
                        independently process technical connection information
                        when accessed.
                    </p>
                </section>

                <section>
                    <h2>7. Email</h2>

                    <p>Email is used for:</p>

                    <ul>
                        <li>Account verification.</li>
                        <li>Confirmation of email address changes.</li>
                        <li>
                            Responding to account-related, service-related or
                            privacy-related enquiries.
                        </li>
                    </ul>

                    <p>
                        Rio Theaters uses the Gmail API to send automated
                        account-related emails through its own authorized Gmail
                        account.
                    </p>

                    <p>
                        Information necessary to deliver these messages,
                        including the recipient's email address, account name
                        and verification or confirmation link, is provided to
                        Google's email delivery service.
                    </p>

                    <p>
                        This integration does not grant Rio Theaters access to
                        the personal mailboxes of its users.
                    </p>

                    <p>
                        The contact and sending email address used for the
                        service is:{" "}
                        <a href="mailto:riotheaters@gmail.com">
                            riotheaters@gmail.com
                        </a>
                    </p>
                </section>

                <section>
                    <h2>8. Hosting and Third-Party Services</h2>

                    <p>
                        Rio Theaters uses the following third-party services:
                    </p>

                    <h3>CSC – IT Center for Science</h3>

                    <ul>
                        <li>
                            Rahti is used for hosting the application and its
                            microservices.
                        </li>
                        <li>
                            PostgreSQL is used for application database storage
                            within the hosting environment.
                        </li>
                        <li>
                            Allas object storage is used for encrypted database
                            backups.
                        </li>
                    </ul>

                    <h3>Google</h3>

                    <ul>
                        <li>
                            Google Sign-In is used as an optional authentication
                            method.
                        </li>
                        <li>
                            Gmail API is used for sending account verification
                            and email change confirmation messages.
                        </li>
                        <li>Google Fonts is used to provide website fonts.</li>
                    </ul>

                    <p>
                        Google Sign-In information is used for account creation,
                        identification, authentication and associated account
                        functionality.
                    </p>

                    <p>
                        Rio Theaters' use and transfer of information received
                        from Google APIs will adhere to the{" "}
                        <a href="https://developers.google.com/terms/api-services-user-data-policy">
                            Google API Services User Data Policy
                        </a>
                        , including its Limited Use requirements.
                    </p>

                    <p>
                        Further information is available in the{" "}
                        <a href="https://policies.google.com/privacy">
                            Google Privacy Policy
                        </a>{" "}
                        and Google's{" "}
                        <a href="https://policies.google.com/privacy/frameworks">
                            legal frameworks for data transfers
                        </a>
                        .
                    </p>

                    <h3>Stripe</h3>

                    <p>
                        Stripe is used for payment processing through its hosted
                        Checkout service.
                    </p>

                    <p>
                        When initiating a payment, Rio Theaters provides Stripe
                        with information necessary to process the transaction,
                        including the customer's email address, booking
                        references, transaction amount and currency.
                    </p>

                    <p>
                        Payment card information is handled directly by Stripe.
                    </p>

                    <p>
                        Rio Theaters uses Stripe's test environment. Real payment
                        card information should not be entered when using the
                        application.
                    </p>

                    <p>
                        Further information is available in the{" "}
                        <a href="https://stripe.com/privacy">
                            Stripe Privacy Policy
                        </a>
                        .
                    </p>

                    <h3>GitHub</h3>

                    <p>
                        GitHub is used for source code management, automated
                        testing and deployment of the application.
                    </p>

                    <p>
                        During automated database backup operations, application
                        data may be temporarily processed within GitHub Actions.
                        Database backups are encrypted before being transferred
                        to CSC Allas for persistent storage. The backup workflow
                        is designed to remove temporary backup files upon
                        completion.
                    </p>

                    <p>
                        Further information is available in the{" "}
                        <a href="https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement">
                            GitHub Privacy Statement
                        </a>
                        .
                    </p>

                    <h3>Open Movie Database (OMDb)</h3>

                    <p>
                        OMDb is used to retrieve movie information and associated
                        movie poster references. Requests to OMDb concern movie
                        information rather than customer account information.
                    </p>

                    <p>
                        Movie posters and other external images may be loaded
                        directly from third-party servers.
                    </p>

                    <h3>YouTube</h3>

                    <p>
                        The application may provide links to YouTube for finding
                        movie trailers. When following these links, users access
                        YouTube as an external service.
                    </p>

                    <p>
                        These providers may process information as necessary to
                        provide their respective services. Their processing is
                        also subject to their own applicable privacy policies.
                    </p>
                </section>

                <section>
                    <h2>9. Data Sharing</h2>

                    <p>Personal data is not sold.</p>

                    <p>
                        Personal data is not shared with advertisers for
                        advertising or marketing purposes.
                    </p>

                    <p>
                        Personal data may be shared or accessed when necessary
                        for:
                    </p>

                    <ul>
                        <li>Hosting and maintaining the service.</li>
                        <li>Storing and backing up the application database.</li>
                        <li>Authenticating users through Google Sign-In.</li>
                        <li>Sending account-related emails.</li>
                        <li>Processing and verifying payments.</li>
                        <li>Complying with applicable legal obligations.</li>
                        <li>Protecting the security of the service.</li>
                    </ul>

                    <p>
                        Google account information is not used for advertising,
                        behavioral profiling, sale to third parties or purposes
                        unrelated to the application's disclosed functionality.
                    </p>

                    <h3>International data transfers</h3>

                    <p>
                        The application's primary database and persistent
                        database backups are hosted in Finland using CSC's
                        infrastructure.
                    </p>

                    <p>
                        Certain third-party services used for authentication,
                        email delivery, payment processing, automated deployment
                        and external resources may process personal data outside
                        the European Economic Area (EEA).
                    </p>

                    <p>
                        Where applicable, international data transfers must be
                        subject to safeguards provided under the GDPR. Safeguards
                        described by the relevant service providers include
                        European Commission adequacy decisions, the EU–US Data
                        Privacy Framework and Standard Contractual Clauses.
                    </p>

                    <p>
                        Further information about international data processing
                        is available through the respective service providers'
                        privacy policies. Users may also contact the data
                        controllers for information about the applicable
                        safeguards and to request copies of those safeguards.
                    </p>
                </section>

                <section>
                    <h2>10. Data Retention</h2>

                    <p>
                        Account information, including information obtained
                        through Google Sign-In, is retained for as long as the
                        account exists and the educational project remains
                        operational, subject to applicable deletion rights.
                    </p>

                    <p>
                        Booking, reservation and payment information may be
                        retained for the duration of the educational project
                        where necessary to manage bookings, maintain transaction
                        records, test the application and demonstrate its
                        functionality.
                    </p>

                    <p>
                        Authentication sessions are valid for up to 14 days.
                        Temporary Google Sign-In cookies are valid for up to
                        five minutes.
                    </p>

                    <p>
                        Email verification and email change confirmation links
                        are valid for up to 24 hours. Expiration of a session or
                        confirmation link does not necessarily mean that its
                        associated database record is immediately deleted.
                    </p>

                    <p>
                        Browser session storage is normally cleared when the
                        corresponding browser tab or session is closed, or when
                        the stored information is no longer required by the
                        application.
                    </p>

                    <p>
                        Diagnostic logs are retained only as long as necessary
                        for debugging, maintenance and security.
                    </p>

                    <p>
                        Database backups are retained only as long as necessary
                        for recovery and maintenance during the educational
                        project.
                    </p>

                    <p>
                        Email correspondence is retained only as long as
                        necessary to address the relevant enquiry or account
                        operation.
                    </p>

                    <h3>Project decommissioning</h3>

                    <p>
                        Rio Theaters is operated for a limited period for
                        educational, development, testing and demonstration
                        purposes.
                    </p>

                    <p>
                        Once these activities have concluded and the application
                        is permanently decommissioned, personal data under the
                        control of the development team, including database
                        backups, will be deleted or anonymized without undue
                        delay, unless continued retention is required by
                        applicable law.
                    </p>

                    <p>
                        The application's source code, technical documentation
                        and anonymized or synthetic demonstration data may be
                        retained for educational and portfolio purposes.
                    </p>
                </section>

                <section>
                    <h2>11. User Rights</h2>

                    <p>
                        Depending on applicable law, you have the right to:
                    </p>

                    <ul>
                        <li>Request access to your personal data.</li>
                        <li>
                            Request correction of incorrect or incomplete data.
                        </li>
                        <li>Request deletion of your personal data.</li>
                        <li>Object to certain processing of your personal data.</li>
                        <li>Request restriction of processing.</li>
                        <li>
                            Request a copy of your data in a portable format,
                            where applicable.
                        </li>
                        <li>
                            Lodge a complaint with a competent data protection
                            authority.
                        </li>
                    </ul>

                    <p>
                        In Finland, the supervisory authority is the{" "}
                        <a href="https://tietosuoja.fi/en/home">
                            Office of the Data Protection Ombudsman
                        </a>
                        .
                    </p>

                    <p>
                        To make a request, contact:{" "}
                        <a href="mailto:riotheaters@gmail.com">
                            riotheaters@gmail.com
                        </a>
                    </p>
                </section>

                <section>
                    <h2>12. Account and Data Deletion</h2>

                    <p>
                        If you want your account, information obtained through
                        Google Sign-In, or other personal data deleted, contact:{" "}
                        <a href="mailto:riotheaters@gmail.com">
                            riotheaters@gmail.com
                        </a>
                    </p>

                    <p>
                        The data controllers may request confirmation of your
                        identity before processing a deletion request.
                    </p>

                    <p>
                        Valid deletion requests will be handled without undue
                        delay and in accordance with applicable data protection
                        legislation.
                    </p>

                    <p>
                        Some information may be retained where a legal
                        obligation or other applicable legal ground requires
                        continued retention.
                    </p>

                    <p>
                        Previously created database backups may temporarily
                        contain copies of deleted information until those
                        backups are removed. If a backup is restored, previously
                        fulfilled deletion requests will be reapplied where
                        necessary.
                    </p>

                    <p>
                        Users who sign in using Google may also revoke the
                        application's access through their{" "}
                        <a href="https://myaccount.google.com/connections">
                            Google account settings
                        </a>
                        . Revoking Google access does not automatically delete
                        information previously stored by Rio Theaters.
                    </p>
                </section>

                <section>
                    <h2>13. Security</h2>

                    <p>
                        Technical measures are used to protect personal data
                        against unauthorized access and misuse.
                    </p>

                    <p>These measures include:</p>

                    <ul>
                        <li>
                            Securely hashed passwords using salted password
                            hashing.
                        </li>
                        <li>
                            Hashing of authentication session tokens,
                            verification tokens and guest booking access tokens
                            stored in the database.
                        </li>
                        <li>
                            Time-limited authentication and email verification
                            mechanisms.
                        </li>
                        <li>
                            Secure authentication cookies in the hosted
                            environment.
                        </li>
                        <li>
                            Account-based authorization and administrator access
                            controls.
                        </li>
                        <li>HTTPS connections to the hosted application.</li>
                        <li>Encrypted database backups.</li>
                    </ul>

                    <p>
                        However, no online service can guarantee absolute
                        security.
                    </p>
                </section>

                <section>
                    <h2>14. Children</h2>

                    <p>
                        Rio Theaters provides ticket options for children as
                        part of its cinema booking functionality.
                    </p>

                    <p>
                        Selecting a child ticket does not require the collection
                        of the child's name or date of birth.
                    </p>

                    <p>
                        Children who are not legally permitted to use online
                        services independently should use the service with the
                        assistance or authorization of a parent or legal
                        guardian.
                    </p>
                </section>

                <section>
                    <h2>15. Changes to This Privacy Policy</h2>

                    <p>
                        This Privacy Policy may be updated from time to time to
                        reflect changes to the application's functionality, data
                        processing practices or applicable legal requirements.
                    </p>

                    <p>
                        When changes are made, the "Last updated" date at the top
                        of this page will be updated.
                    </p>

                    <p>
                        Where required, users will be notified of changes
                        affecting their personal data or asked to provide
                        renewed consent.
                    </p>
                </section>

                <section>
                    <h2>16. Contact</h2>

                    <p>
                        For privacy-related questions or requests, contact:{" "}
                        <a href="mailto:riotheaters@gmail.com">
                            riotheaters@gmail.com
                        </a>
                    </p>
                </section>
            </div>
        </article>
    );
}