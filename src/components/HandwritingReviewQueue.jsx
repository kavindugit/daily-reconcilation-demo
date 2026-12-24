'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { toast, ToastContainer } from 'react-toastify';
import 'react-toastify/dist/ReactToastify.css';
import { canApprove as canApproveRole } from '../utils/permissions';
import { formatDay, formatTime, methodLabel, money, plainCode } from '../utils/format';
import { QueueFrame, SlipLink, SlipPreview, queueBranch } from './QueueParts';
import { Cell, Good, HeadCell, Row, Table } from './ui';
import ConfirmActionModal from './ConfirmActionModal';

const FILTERS = [
  { id: 'PENDING', label: 'Pending', empty: 'No slips are waiting for review.' },
  { id: 'ACCEPTED', label: 'Accepted', empty: 'No slips have been accepted.' },
  { id: 'REJECTED', label: 'Rejected', empty: 'No slips have been rejected.' },
  { id: 'ALL', label: 'All', empty: 'No slips have been stopped.' },
];

const NO_CONFIRM = { isOpen: false, action: null, queueId: null, item: null };

/** "reference_no" as "reference number" */
const fieldName = (field) => field.replace(/_no$/, ' number').replace(/_/g, ' ');

const amountOf = (item) => {
  const raw = item?.extracted_data?.amount;
  return raw != null ? money(parseFloat(String(raw).replace(/,/g, ''))) : null;
};

const branchOf = (item) => queueBranch(item.sbu, item.extracted_data?.uploader_branch);

export default function HandwritingReviewQueue({ reviewerUsername = 'admin@demo' }) {
  const canApprove = canApproveRole();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('PENDING');
  const [actingId, setActingId] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [confirmModal, setConfirmModal] = useState(NO_CONFIRM);

  const fetchQueue = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/v2/auditor/handwriting-review-queue?status=${filter}`);
      if (res.ok) setItems(await res.json());
    } catch (e) {
      console.error('Failed to fetch handwriting review queue', e);
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    fetchQueue();
  }, [fetchQueue]);

  const confirmAction = (queueId, action, item = null) => {
    setConfirmModal({ isOpen: true, action, queueId, item });
  };

  const executeAction = async () => {
    const { action, queueId } = confirmModal;
    setActingId(queueId);
    try {
      const formData = new FormData();
      formData.append('reviewed_by', reviewerUsername);
      const res = await fetch(`/api/v2/auditor/handwriting-review-queue/${queueId}/${action}`, {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Request failed');

      if (action === 'accept' && data.session_status) {
        toast.success(`The slip is accepted. The day is now marked ${plainCode(data.session_status)}.`);
      } else {
        toast.info('The slip is rejected and deleted.');
      }
      fetchQueue();
    } catch (e) {
      toast.error(`Not saved: ${e.message}`);
    } finally {
      setActingId(null);
      setConfirmModal(NO_CONFIRM);
    }
  };

  const isAccepting = confirmModal.action === 'accept';

  return (
    <>
      <ToastContainer position="top-right" autoClose={4000} hideProgressBar icon={false} />

      <QueueFrame
        title="Handwriting exceptions"
        text="AI stopped these slips because the writing looks changed. Check that the money reached the bank before you accept one."
        filters={FILTERS}
        filter={filter}
        onFilter={setFilter}
        onRefresh={fetchQueue}
        refreshLabel="Refresh fraud review queue"
        loading={loading}
        isEmpty={items.length === 0}
      >
        <Table className="stack-lg">
          <thead>
            <Row>
              <HeadCell>Slip</HeadCell>
              <HeadCell>Branch and day</HeadCell>
              <HeadCell>Paid by</HeadCell>
              <HeadCell className="text-right">Amount (LKR)</HeadCell>
              <HeadCell>Suspected fields</HeadCell>
              <HeadCell>Status</HeadCell>
              <HeadCell>
                <span className="sr-only">Actions</span>
              </HeadCell>
            </Row>
          </thead>
          <tbody>
            {items.map((item) => (
              <Row key={item.queue_id} className="grid-cols-2 gap-x-5 gap-y-3 py-5 sm:grid-cols-4">
                <Cell className="col-span-2 lg:max-w-[17rem]">
                  <SlipLink name={item.filename} onOpen={() => setPreviewUrl(item.file_url)} />
                  <span className="block text-sm text-soft">Sent {formatTime(item.created_at) || 'at an unknown time'}</span>
                </Cell>
                <Cell>
                  <span className="font-semibold">{branchOf(item)}</span>
                  <span className="block text-soft">{formatDay(item.session_date)}</span>
                </Cell>
                <Cell label="Paid by">{methodLabel(item.payment_method) || 'Not known'}</Cell>
                <Cell label="Amount (LKR)" className="font-semibold [&>span]:font-normal lg:text-right">
                  {amountOf(item) || 'Not read'}
                </Cell>
                <Cell label="Suspected fields">
                  {(item.suspected_fields || []).map(fieldName).join(', ') || 'Not known'}
                </Cell>
                <Cell label="Status">
                  {item.status === 'ACCEPTED' ? (
                    <Good>Accepted</Good>
                  ) : item.status === 'REJECTED' ? (
                    <span className="font-semibold">Rejected</span>
                  ) : (
                    'Pending review'
                  )}
                  {item.reviewed_by && (
                    <span className="block text-sm text-soft [overflow-wrap:anywhere]">by {item.reviewed_by}</span>
                  )}
                </Cell>
                <Cell className="col-span-2 self-end empty:hidden sm:col-span-1 lg:text-right">
                  {item.status === 'PENDING' &&
                    (canApprove ? (
                      <div className="pair lg:justify-end">
                        <button
                          type="button"
                          onClick={() => confirmAction(item.queue_id, 'accept', item)}
                          disabled={actingId === item.queue_id}
                          className="btn btn-solid cut-r max-sm:flex-1 sm:px-4"
                        >
                          Accept
                        </button>
                        <button
                          type="button"
                          onClick={() => confirmAction(item.queue_id, 'reject', item)}
                          disabled={actingId === item.queue_id}
                          className="btn btn-pale cut-l max-sm:flex-1 sm:px-4"
                        >
                          Reject
                        </button>
                      </div>
                    ) : (
                      <span className="text-soft">View only</span>
                    ))}
                </Cell>
              </Row>
            ))}
          </tbody>
        </Table>
      </QueueFrame>

      <SlipPreview url={previewUrl} onClose={() => setPreviewUrl(null)} />

      <ConfirmActionModal
        isOpen={confirmModal.isOpen}
        title={isAccepting ? 'Check the bank first' : 'Reject this slip?'}
        message={
          isAccepting
            ? 'Look at the bank statement. Accept the slip only if the payment is there, in the right account.'
            : 'The file will be deleted and cannot be recovered.'
        }
        details={
          isAccepting && confirmModal.item
            ? [
                {
                  label: 'Account number',
                  value: confirmModal.item.extracted_data?.account_no || 'Not read, check it on the slip',
                },
                { label: 'Amount (LKR)', value: amountOf(confirmModal.item) },
                { label: 'Reference number', value: confirmModal.item.extracted_data?.reference_no },
                { label: 'Paid by', value: methodLabel(confirmModal.item.payment_method) },
                { label: 'Branch', value: branchOf(confirmModal.item) },
              ]
            : null
        }
        requireCheckbox={isAccepting}
        checkboxLabel="I have checked the bank account and verified that this payment is received."
        confirmText={isAccepting ? 'Accept the slip' : 'Reject and delete'}
        intent={isAccepting ? 'success' : 'danger'}
        isProcessing={actingId !== null}
        onConfirm={executeAction}
        onCancel={() => setConfirmModal(NO_CONFIRM)}
      />
    </>
  );
}
