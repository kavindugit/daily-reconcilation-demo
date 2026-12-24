'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { toast, ToastContainer } from 'react-toastify';
import 'react-toastify/dist/ReactToastify.css';
import { canApprove as canApproveRole } from '../utils/permissions';
import { formatDay, formatTime } from '../utils/format';
import { QueueFrame, SlipLink, SlipPreview, queueBranch } from './QueueParts';
import { Cell, Differs, Good, HeadCell, Row, Table } from './ui';
import ConfirmActionModal from './ConfirmActionModal';

const FILTERS = [
  { id: 'PENDING', label: 'Pending', empty: 'No cancelled invoices are waiting for review.' },
  { id: 'REVIEWED', label: 'Reviewed', empty: 'No cancelled invoices have been reviewed.' },
  { id: 'ALL', label: 'All', empty: 'No cancelled invoices have a mismatch.' },
];

/** Keeps a vehicle number such as CAB-9662 on one line */
const keepNumbers = (text) =>
  String(text || '')
    .split(/(\S+-\S+)/)
    .map((part, index) => (index % 2 ? <span key={index} className="whitespace-nowrap">{part}</span> : part));

export default function CancelMismatchQueue({ reviewerUsername = 'accountant@demo' }) {
  const canApprove = canApproveRole();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('PENDING');
  const [actingId, setActingId] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [confirmModal, setConfirmModal] = useState({ isOpen: false, queueId: null });

  const fetchQueue = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/v2/reconciliation/cancel-mismatches');
      if (res.ok) {
        const data = await res.json();
        const filtered = filter === 'ALL' ? data : data.filter((d) => d.status === filter);
        setItems(filtered);
      }
    } catch (e) {
      console.error('Failed to fetch cancel mismatches queue', e);
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    fetchQueue();
  }, [fetchQueue]);

  const confirmAction = (queueId) => {
    setConfirmModal({ isOpen: true, queueId });
  };

  const executeAction = async () => {
    const { queueId } = confirmModal;
    setActingId(queueId);
    try {
      const formData = new FormData();
      formData.append('username', reviewerUsername);
      const res = await fetch(`/api/v2/reconciliation/cancel-mismatches/${queueId}/resolve`, {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Request failed');

      fetchQueue();
    } catch (e) {
      toast.error(`Not saved: ${e.message}`);
    } finally {
      setActingId(null);
      setConfirmModal({ isOpen: false, queueId: null });
    }
  };

  return (
    <>
      <ToastContainer position="top-right" autoClose={4000} hideProgressBar icon={false} />

      <QueueFrame
        title="Cancellation discrepancies"
        text="A cancelled invoice needs two slips that agree. These ones do not. Open the slips and check them."
        filters={FILTERS}
        filter={filter}
        onFilter={setFilter}
        onRefresh={fetchQueue}
        refreshLabel="Refresh cancellation discrepancies"
        loading={loading}
        isEmpty={items.length === 0}
      >
        <Table>
          <thead>
            <Row>
              <HeadCell>Invoice</HeadCell>
              <HeadCell>Branch and day</HeadCell>
              <HeadCell>What differs</HeadCell>
              <HeadCell>Evidence slips</HeadCell>
              <HeadCell>Status</HeadCell>
              <HeadCell>
                <span className="sr-only">Actions</span>
              </HeadCell>
            </Row>
          </thead>
          <tbody>
            {items.map((item) => (
              <Row key={item.queue_id} className="grid-cols-2 gap-x-5 gap-y-3 py-5">
                <Cell>
                  <span className="font-semibold">{item.invoice_id}</span>
                  <span className="block text-sm text-soft">Sent {formatTime(item.created_at) || 'at an unknown time'}</span>
                </Cell>
                <Cell>
                  <span className="font-semibold">{queueBranch(item.sbu, item.branch)}</span>
                  <span className="block text-soft">{formatDay(item.session_date)}</span>
                </Cell>
                <Cell className="col-span-2 [overflow-wrap:anywhere] md:w-[30%]">
                  <Differs>{keepNumbers(item.mismatch_note)}</Differs>
                </Cell>
                <Cell label="Evidence slips">
                  <span className="flex flex-wrap gap-x-4">
                    {(item.uploaded_slips || []).map((slip, idx) => (
                      <SlipLink
                        key={idx}
                        name={slip.filename || `slip ${idx + 1}`}
                        label={`Slip ${idx + 1}`}
                        onOpen={() => setPreviewUrl(slip.url || slip.file_url)}
                      />
                    ))}
                  </span>
                </Cell>
                <Cell label="Status">
                  {item.status === 'REVIEWED' ? <Good>Reviewed</Good> : 'Pending review'}
                  {item.reviewed_by && (
                    <span className="block text-sm text-soft [overflow-wrap:anywhere]">by {item.reviewed_by}</span>
                  )}
                </Cell>
                <Cell className="col-span-2 empty:hidden md:text-right">
                  {item.status === 'PENDING' &&
                    (canApprove ? (
                      <button
                        type="button"
                        onClick={() => confirmAction(item.queue_id)}
                        disabled={actingId === item.queue_id}
                        className="btn btn-solid max-sm:w-full md:px-4"
                      >
                        {actingId === item.queue_id ? 'Saving' : 'Mark reviewed'}
                      </button>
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
        title="Mark as reviewed?"
        message="Do this after you have checked both slips."
        confirmText="Mark reviewed"
        intent="info"
        isProcessing={actingId !== null}
        onConfirm={executeAction}
        onCancel={() => setConfirmModal({ isOpen: false, queueId: null })}
      />
    </>
  );
}
