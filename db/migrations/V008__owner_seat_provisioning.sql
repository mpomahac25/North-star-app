-- Provision the cinema owner's account and the statuses
-- required to reserve Seat #1 for every screening.

-- Do not automatically promote an existing account to administrator.
-- If the owner username or email already exists, migration must fail
-- so the identity conflict can be investigated.

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM users
        WHERE LOWER(username) = 'owner'
           OR LOWER(email) = 'riotheaters@gmail.com'
    ) THEN
        RAISE EXCEPTION
            'Owner account provisioning failed: username or email already exists.';
    END IF;
END
$$;

-- Create the cinema owner's administrative account.
-- The password is configured separately after migration.
INSERT INTO users (
    username,
    email,
    password_hash,
    email_verified,
    is_admin,
    display_name
)
VALUES (
    'owner',
    'riotheaters@gmail.com',
    NULL,
    TRUE,
    TRUE,
    'Rio Theatres'
);

-- Ensure required order statuses exist.
INSERT INTO order_statuses (name)
VALUES ('confirmed')
ON CONFLICT (name) DO NOTHING;

-- Ensure required reservation statuses exist.
INSERT INTO reservation_statuses (name)
VALUES
    ('reserved'),
    ('cancelled')
ON CONFLICT (name) DO NOTHING;