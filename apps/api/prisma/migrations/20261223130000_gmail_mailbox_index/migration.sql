-- Gmail ignores the dots of an address, so ahmed.samy@gmail.com and ahmedsamy@gmail.com are one mailbox. Google sign-in
-- and «نسيت كلمة المرور» look an account up by the address without its dots (identity/email-accounts.ts, accountsAt).
-- Not unique: two spellings may already hold two accounts. Only adds; older code does not use it.
CREATE INDEX "User_gmail_mailbox_idx" ON "User" (replace(split_part("email", '@', 1), '.', '')) WHERE "email" ~ '@(gmail|googlemail)[.]com$';
