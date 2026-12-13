# Business Use Case Notes

## 1. Automated Email Triggering
* The system features an automated email trigger.
* The time this email is triggered can be configured dynamically by an administrator via the Admin Dashboard.

## 2. Branch and Spareparts Data Segmentation
* The system serves multiple physical branches (e.g., Borella, Maradana, Panchikawaththa).
* Each branch handles its own set of invoices and amounts.
* **Spareparts** is treated as a "virtual branch" within the system rather than a separate standalone entity.
* The invoices for the Spareparts virtual branch are allocated to the respective physical branches using specific **manager numbers**.

## 3. User Access & Editing Permissions
When a user logs in from a specific branch (e.g., Borella):
* **Viewing Own Branch:** Selecting the "Borella" branch allows the user to view all invoices and data specific to Borella.
* **Viewing Spareparts:** Selecting the "Spareparts" virtual branch will load **all** spareparts-related invoices across the system.
* **Editing Restrictions (Crucial):** Even though the user can see all spareparts invoices when the Spareparts branch is selected, they are **only permitted to edit/interact with the invoices that belong to their specific branch** (Borella in this example, identified by the assigned manager numbers). The same security and editing restrictions apply to all other branches.

## 4. Daily Workflow, Submissions, & Security Deadline
* **Daily Uploads:** Employees log in daily to reconcile the previous day's sales data. They fill in tables and upload evidence (slips) corresponding to each payment method. Since all slips might not be available at the same time, this is an iterative process.
* **Two-Tier Submission System:**
    * **Partial Submit:** Users can upload partial evidence and click a standard "Submit" button to save their ongoing progress.
    * **Major Submit:** Once *all* evidence is completely uploaded, the user clicks a "Major Submit" button.
* **Calculations on Major Submit:** When the Major Submit is triggered, the system performs final internal calculations to determine:
    * Total missing amounts across all evidence.
    * Specific payment methods that are missing evidence.
    * The exact missing amount for each respective payment type.
* **Security Email Trigger (The Deadline):**
    * There is a daily deadline (typically 11 AM, configurable by admins) designed as a security measure to ensure owners get data on time and to prevent fraudulent delays.
    * **If the 11 AM deadline passes and the user has NOT clicked the Major Submit button:** The system automatically forcefully runs the calculations (missing amounts, missing methods, etc.) based on whatever partial data was saved via the standard submit.
    * It then triggers the email report directly to the owners. It is entirely the branch user's responsibility to upload all slips and complete the Major Submit before this deadline.

## 5. The T-5 Minute Lock and History Transition
Exactly **5 minutes before** the security email is triggered (e.g., at 10:55 AM for an 11:00 AM trigger), the system initiates a strict cut-off sequence:

* **Three Automated Actions at T-5 Minutes:**
    1. **Start Calculations:** The system runs the final calculations for missing amounts and missing methods based on the current data.
    2. **Create History Entry:** A permanent entry is created in the Reconciliation History for that date. This entry captures exactly what was filled in the table (cash, card, visa, cancel, etc.) and whatever documents were successfully uploaded by that exact second, even if everything is completely empty.
    3. **Lock the Date:** The target date (yesterday) is immediately locked from further standard submissions.

* **User Experience & Redirection After Lock:**
    * **Late Loaders:** If a user logs in and tries to load yesterday's data after 10:55 AM, the main entry table will refuse to load it. Instead, the user is automatically redirected to the **Reconciliation History tab**, where they must interact with the newly created historical entry.
    * **Mid-Upload Cut-off (Crucial UX):** If a user loaded the data at 10:53 AM, took a while selecting files, and clicks "update/submit" at 10:56 AM, the system will block the upload. 
    * **Failure Notification:** The system will notify the user: *"You cannot upload here anymore. Please move to the history tab to upload these documents."* Crucially, the system must clearly tell the user **exactly which files were rejected/not received**, so they know precisely what needs to be re-uploaded on the history page.

## 6. History View, Invoice Display Logic & Table Edit Cut-offs
* **Reconciliation History View Features:** When users review a past session in the history tab, they have access to:
    * The summary table showing saved data (cash, card, cancel).
    * Previously uploaded slips and evidence.
    * The ability to upload new/missing slips to settle issues.
    * The UI to transfer/share surplus funds to other dates (already implemented).
* **Table Display & Calculation Logic:**
    * **Strict Filtering:** Inside the table (for both main view and history), the system must **only** display invoices belonging to that physical branch **AND** the spareparts invoices related specifically to that branch (identified by manager numbers). 
    * It must **not** display spareparts invoices belonging to other branches.
    * **Calculations:** All calculations for expected totals must seamlessly combine the branch's own invoices and its related spareparts invoices.
* **Handling Empty/Partial Tables at Lock Time:**
    * If the T-5 lock occurs and the user has not filled or only partially filled the table, the system cannot accurately calculate method-by-method discrepancies. 
    * The email sent to the owner must explicitly state that the user "did not fill the table" or "partially filled the table" to explain why precise method-by-method data is unavailable.
* **Mid-Table-Edit Cut-off (UX):**
    * Similar to file uploads, if a user is actively typing or filling out the table and tries to save/submit at 10:56 AM (after the lock), the system will block the entry.
    * The user will be notified that their table entries were not accepted and instructed to navigate to the History tab to update the table there.

## 7. Required Changes for the Reconciliation History Page
* The existing layout and functionality of the Reconciliation History review page are generally correct and should be preserved.
* **The Two Necessary Changes:**
    1. **Editable Table:** The summary table in the history view (which is currently read-only) needs to be made **editable** so users can fill in missing data after the deadline.
    2. **Include Spareparts:** This history table must also display the branch's allocated spareparts invoices, adhering to the strict filtering rules mentioned in Section 6.

## 8. Consolidated Email Reporting
* **Single Email Dispatch:** When the deadline (e.g., 11:00 AM) triggers, the system must **not** send separate emails for each individual branch (e.g., one for Borella, one for Maradana, etc.).
* **Consolidated Report:** It must compile the data for **all branches** into a single, comprehensive, and well-structured email report. This ensures that even if new branches are added in the future, the owner always receives just one unified overview of the entire system's daily sales reconciliation.
