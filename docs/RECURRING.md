# Recurring expenses and savings

Group admins can schedule a previously saved expense from the summary or a deposit from the common fund. Manage schedules while online. Check the amount, split and next date before saving. Changing or deleting the original record leaves the schedule intact. Remove the schedule and create another to change its terms.

- Expenses repeat automatically with the saved split. The server checks at startup and every minute, catching up one missed occurrence per series per run. It copies neither receipts nor notes.
- Deposits wait for an admin to confirm receipt in the fund. BoteSplit never transfers money. Skip a date if the deposit did not happen.
- Weekly and monthly dates follow the time zone used at setup. A 31st falls on the last day of shorter months and returns to the 31st when possible. The suggested first date is in the future. Choosing today can trigger an expense immediately.
- Archiving pauses schedules. Remove and recreate paused schedules after resolving the cause. Removing a schedule keeps recorded transactions.
- The savings target tracks the current fund balance. Spending from the fund reduces progress. Clearing the target leaves the balance unchanged.
