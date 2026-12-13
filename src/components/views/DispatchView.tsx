import React, { useState } from 'react';
import { ArrowLeft, Truck, FileText, CheckCircle2, Pencil, X, Check } from 'lucide-react';
import { FactoryState, PackJob, DispatchLog } from '../../types';

interface DispatchViewProps {
  state: FactoryState;
  onBackToHub: () => void;
  onSaveState: (state: FactoryState) => void;
  onOpenChallanModal: (data: any) => void;
}

export const DispatchView: React.FC<DispatchViewProps> = ({
  state,
  onBackToHub,
  onSaveState,
  onOpenChallanModal
}) => {
  const { packJobs } = state;
  const [selectedCust, setSelectedCust] = useState('');
  const [invoiceNo, setInvoiceNo] = useState('');
  const [gtNo, setGtNo] = useState('');
  const [dispatchDate, setDispatchDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [dispatchQuantities, setDispatchQuantities] = useState<Record<string, number>>({});
  const [toastBanner, setToastBanner] = useState<{ type: 'error' | 'success' | 'info'; message: string } | null>(null);
  const showToast = (message: string, type: 'error' | 'success' | 'info' = 'info') => {
    setToastBanner({ type, message });
    setTimeout(() => {
      setToastBanner((prev) => (prev?.message === message ? null : prev));
    }, 5500);
  };

  // Completed Dispatch Edit Modal State
  const [editingDispatch, setEditingDispatch] = useState<{
    packJob: PackJob;
    logIdx: number;
    log: DispatchLog;
  } | null>(null);
  const [editInvoiceNo, setEditInvoiceNo] = useState('');
  const [editGtNo, setEditGtNo] = useState('');
  const [editDispatchDate, setEditDispatchDate] = useState('');
  const [editBoxes, setEditBoxes] = useState('');

  const handleOpenEditDispatch = (packJob: PackJob, logIdx: number, log: DispatchLog) => {
    setEditingDispatch({ packJob, logIdx, log });
    setEditInvoiceNo(log.invoiceNo || '');
    setEditGtNo(log.gtNo || '');
    setEditDispatchDate(log.date || new Date().toISOString().split('T')[0]);
    setEditBoxes(String(log.boxes || 0));
  };

  const handleSaveEditedDispatch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDispatch) return;
    const { packJob, logIdx } = editingDispatch;
    const newBoxes = Math.max(0, parseInt(editBoxes, 10) || 0);
    const invUpper = editInvoiceNo.trim().toUpperCase();
    const gtUpper = editGtNo.trim().toUpperCase();

    const updatedPackJobs = packJobs.map((pj) => {
      if (pj.id !== packJob.id) return pj;
      const updatedLogs = (pj.dispatchLogs || []).map((dl, idx) => {
        if (idx !== logIdx) return dl;
        return {
          ...dl,
          invoiceNo: invUpper || dl.invoiceNo,
          gtNo: gtUpper || dl.gtNo,
          date: editDispatchDate || dl.date,
          boxes: newBoxes,
          pcs: newBoxes * (pj.pcsPerBox || 1)
        };
      });
      const totalDispatchedBoxes = updatedLogs.reduce((sum, dl) => sum + (dl.boxes || 0), 0);
      const isFullyDone = totalDispatchedBoxes * (pj.pcsPerBox || 1) >= pj.orderQty;
      const newStatus =
        totalDispatchedBoxes <= 0
          ? ((pj.packedBoxes || 0) * (pj.pcsPerBox || 1) >= pj.orderQty ? 'Finished Packing' : 'Partially Packed')
          : isFullyDone
            ? '100% Dispatched & Closed'
            : 'Partially Dispatched';

      return {
        ...pj,
        dispatchedBoxes: totalDispatchedBoxes,
        status: newStatus,
        dispatchLogs: updatedLogs
      };
    });

    const newAuditLog = {
      jobId: packJob.id,
      product: packJob.kitType,
      stage: 'Dispatch',
      machine: 'DISPATCH-EDIT',
      action: `✏️ Dispatch Entry Edited for ${packJob.customer}: Bill=${invUpper}, GT=${gtUpper}, Boxes=${newBoxes}, Date=${editDispatchDate}`,
      worker: 'DISPATCH',
      user: 'disp_user',
      rawDate: new Date().toISOString().split('T')[0],
      timestamp: new Date().toLocaleString()
    };

    onSaveState({
      ...state,
      packJobs: updatedPackJobs,
      logs: [...(state.logs || []), newAuditLog]
    });

    const savedCust = packJob.customer;
    setEditingDispatch(null);
    showToast(`Updated dispatch entry for ${savedCust} (Bill: ${invUpper || 'N/A'}, ${newBoxes} Boxes).`, 'success');
  };

  // Collect customers who have ready boxes
  const readyCustomers = Array.from(
    new Set(
      packJobs
        .filter((pj) => (pj.packedBoxes || 0) - (pj.dispatchedBoxes || 0) > 0)
        .map((pj) => pj.customer)
    )
  );

  const matchedOrders = packJobs.filter(
    (pj) => pj.customer === selectedCust && (pj.packedBoxes || 0) - (pj.dispatchedBoxes || 0) > 0
  );

  const handleCustChange = (cust: string) => {
    setSelectedCust(cust);
    const initialQty: Record<string, number> = {};
    packJobs
      .filter((pj) => pj.customer === cust && (pj.packedBoxes || 0) - (pj.dispatchedBoxes || 0) > 0)
      .forEach((pj) => {
        initialQty[pj.id] = (pj.packedBoxes || 0) - (pj.dispatchedBoxes || 0);
      });
    setDispatchQuantities(initialQty);
  };

  const handleDispatch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCust || !invoiceNo.trim() || !gtNo.trim()) {
      showToast('Please fill Party Name, Invoice Number, and GT/Vehicle number!', 'error');
      return;
    }

    const dispatchedItems: Array<{ orderId: string; item: string; boxes: number; pcs: number }> = [];
    let totalBoxes = 0;

    const updatedPackJobs = packJobs.map((pj) => {
      if (pj.customer !== selectedCust) return pj;
      const sendQty = dispatchQuantities[pj.id] || 0;
      const ready = (pj.packedBoxes || 0) - (pj.dispatchedBoxes || 0);

      if (sendQty > 0 && sendQty <= ready) {
        const newDispatched = (pj.dispatchedBoxes || 0) + sendQty;
        const totalPcs = sendQty * pj.pcsPerBox;

        dispatchedItems.push({
          orderId: pj.id,
          item: pj.kitType,
          boxes: sendQty,
          pcs: totalPcs
        });
        totalBoxes += sendQty;

        const newLogEntry = {
          invoiceNo: invoiceNo.trim().toUpperCase(),
          gtNo: gtNo.trim().toUpperCase(),
          boxes: sendQty,
          pcs: totalPcs,
          date: dispatchDate,
          user: 'DISPATCH'
        };

        const isFullyDone = newDispatched * pj.pcsPerBox >= pj.orderQty;

        return {
          ...pj,
          dispatchedBoxes: newDispatched,
          status: isFullyDone ? '100% Dispatched & Closed' : 'Partially Dispatched',
          dispatchLogs: [...(pj.dispatchLogs || []), newLogEntry]
        };
      }
      return pj;
    });

    if (dispatchedItems.length === 0) {
      showToast('Please specify at least 1 valid box count to dispatch!', 'error');
      return;
    }

    const newAuditLog = {
      jobId: dispatchedItems.map((i) => i.orderId).join(', '),
      product: dispatchedItems.map((i) => i.item).join(', '),
      stage: 'Dispatch',
      machine: 'WAREHOUSE',
      action: `🚚 Dispatched ${totalBoxes} Boxes to ${selectedCust} | Bill: ${invoiceNo.toUpperCase()} | GT: ${gtNo.toUpperCase()}`,
      worker: 'DISPATCH',
      user: 'disp_user',
      rawDate: dispatchDate,
      timestamp: new Date().toLocaleString()
    };

    const dispatchedOrderJobIds = new Set<string>();
    updatedPackJobs.forEach((pj) => {
      if (pj.status === '100% Dispatched & Closed' && pj.issuedCrates) {
        Object.keys(pj.issuedCrates).forEach((jId) => dispatchedOrderJobIds.add(jId));
      }
    });

    const updatedJobs = (state.jobs || []).map((j) => {
      if (!dispatchedOrderJobIds.has(j.id)) return j;
      const hasRemainingFactoryStock =
        (j.availableRolls || 0) > 0 ||
        (j.availableCuttingCrates || 0) > 0 ||
        (j.availableFormingCrates || 0) > 0 ||
        (j.availableForQcCrates || 0) > 0 ||
        (j.availableQcCrates || 0) > 0;
      const hasOpenPackOrderUsingJob = updatedPackJobs.some(
        (pj) =>
          pj.issuedCrates?.[j.id] &&
          pj.status !== '100% Dispatched & Closed'
      );
      if (!hasRemainingFactoryStock && !hasOpenPackOrderUsingJob) {
        return {
          ...j,
          stage: 'Dispatched'
        };
      }
      return j;
    });

    onSaveState({
      ...state,
      jobs: updatedJobs,
      packJobs: updatedPackJobs,
      logs: [...state.logs, newAuditLog]
    });

    onOpenChallanModal({
      customer: selectedCust,
      invoiceNo: invoiceNo.trim().toUpperCase(),
      gtNo: gtNo.trim().toUpperCase(),
      date: dispatchDate,
      items: dispatchedItems,
      totalBoxes: totalBoxes,
      userName: 'DISPATCH DESK'
    });

    setInvoiceNo('');
    setGtNo('');
    setSelectedCust('');
    setDispatchQuantities({});
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-sm mb-6 max-w-3xl mx-auto">
      {toastBanner && (
        <div
          className={`mb-4 px-4 py-3 rounded-xl border shadow-sm flex items-center justify-between gap-3 text-xs font-extrabold ${
            toastBanner.type === 'error'
              ? 'bg-rose-50 border-rose-300 text-rose-800'
              : toastBanner.type === 'success'
                ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                : 'bg-blue-50 border-blue-300 text-blue-800'
          }`}
        >
          <span>{toastBanner.message}</span>
          <button
            type="button"
            onClick={() => setToastBanner(null)}
            className="p-1 rounded hover:bg-black/5 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-5 flex-wrap gap-2">
        <button
          onClick={onBackToHub}
          className="flex items-center gap-1.5 text-xs font-bold text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 px-3 py-1.5 rounded-lg transition cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Main Menu</span>
        </button>
        <div className="flex items-center gap-2">
          <Truck className="w-5 h-5 text-teal-600" />
          <h3 className="text-base font-bold text-[#1a365d] uppercase tracking-wide m-0">
            Multi-Item Dispatch Desk & Invoicing
          </h3>
        </div>
      </div>

      <form onSubmit={handleDispatch} className="space-y-4">
        <div className="bg-teal-50/40 border border-teal-200 p-5 rounded-xl space-y-4">
          <div>
            <label className="block text-xs font-extrabold text-teal-900 uppercase mb-1">
              1. Select Customer / Party Name with Ready Stock:
            </label>
            <select
              value={selectedCust}
              onChange={(e) => handleCustChange(e.target.value)}
              className="w-full px-3 py-2 bg-white border border-teal-300 rounded-lg text-xs font-bold text-slate-800 outline-none"
              required
            >
              <option value="">-- SELECT CUSTOMER PARTY --</option>
              {readyCustomers.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          {selectedCust && (
            <div>
              <span className="text-xs font-bold text-teal-900 uppercase block mb-2">
                2. Ready Packing Orders for {selectedCust}:
              </span>
              <div className="space-y-2">
                {matchedOrders.map((pj) => {
                  const readyBoxes = (pj.packedBoxes || 0) - (pj.dispatchedBoxes || 0);
                  const curVal = dispatchQuantities[pj.id] !== undefined ? dispatchQuantities[pj.id] : readyBoxes;

                  return (
                    <div
                      key={pj.id}
                      className="bg-white border border-slate-200 p-3 rounded-lg flex items-center justify-between flex-wrap gap-2 text-xs"
                    >
                      <div>
                        <div className="font-extrabold text-slate-900">
                          {pj.id} — <span className="text-teal-700">{pj.kitType}</span>
                        </div>
                        <div className="text-slate-500 text-[11px] mt-0.5">
                          Ready in WH: <b className="text-blue-700">{readyBoxes} Boxes</b> (
                          {(readyBoxes * pj.pcsPerBox).toLocaleString()} Pcs)
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <label className="text-slate-600 font-bold">Dispatch Boxes:</label>
                        <input
                          type="number"
                          min={0}
                          max={readyBoxes}
                          value={curVal}
                          onChange={(e) =>
                            setDispatchQuantities({
                              ...dispatchQuantities,
                              [pj.id]: parseInt(e.target.value, 10) || 0
                            })
                          }
                          className="w-24 px-2 py-1 border border-slate-300 rounded text-center font-bold text-xs"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                Invoice / Bill Number:
              </label>
              <input
                type="text"
                value={invoiceNo}
                onChange={(e) => setInvoiceNo(e.target.value)}
                placeholder="e.g. INV-2026-089"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800 outline-none"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                GT / LR / Transporter Vehicle No:
              </label>
              <input
                type="text"
                value={gtNo}
                onChange={(e) => setGtNo(e.target.value)}
                placeholder="e.g. GT-7788 / GJ-03-XX-1122"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800 outline-none"
                required
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
              Actual Dispatch Date:
            </label>
            <input
              type="date"
              value={dispatchDate}
              onChange={(e) => setDispatchDate(e.target.value)}
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800 outline-none"
              required
            />
          </div>

          <button
            type="submit"
            disabled={!selectedCust}
            className="w-full py-3 bg-[#2f855a] hover:bg-[#276749] disabled:opacity-50 text-white font-extrabold text-sm rounded-xl transition shadow-md flex items-center justify-center gap-2 cursor-pointer active:scale-98"
          >
            <Truck className="w-5 h-5" />
            <span>Confirm Multi-Item Dispatch & Print Challan</span>
          </button>
        </div>
      </form>

      {/* ======================================================== */}
      {/* ✅ COMPLETED DISPATCHES HISTORY & EDIT */}
      {/* ======================================================== */}
      {(() => {
        const dispatchHistoryRows: Array<{
          packJob: PackJob;
          logIdx: number;
          log: DispatchLog;
        }> = [];
        packJobs.forEach((pj) => {
          (pj.dispatchLogs || []).forEach((dl, idx) => {
            dispatchHistoryRows.push({ packJob: pj, logIdx: idx, log: dl });
          });
        });
        dispatchHistoryRows.sort((a, b) => (b.log.date || '').localeCompare(a.log.date || ''));

        return (
          <div className="mt-8 pt-6 border-t border-slate-200 space-y-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-teal-600" />
                <h4 className="text-sm font-extrabold text-[#1a365d] uppercase tracking-wide m-0">
                  Completed Dispatches History & Edit
                </h4>
              </div>
              <span className="text-xs font-extrabold bg-emerald-100 text-emerald-800 px-2.5 py-1 rounded-full">
                Total Dispatches: {dispatchHistoryRows.length}
              </span>
            </div>

            {dispatchHistoryRows.length === 0 ? (
              <div className="p-6 text-center bg-slate-50 border border-dashed border-slate-200 rounded-xl text-slate-500 text-xs font-semibold">
                No completed dispatches yet. Dispatched invoices and challans will appear here for tracking & editing.
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-xl shadow-2xs">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-900 text-white font-extrabold uppercase text-[10px] tracking-wider">
                      <th className="px-3 py-2.5">Date</th>
                      <th className="px-3 py-2.5">Invoice / Bill</th>
                      <th className="px-3 py-2.5">GT / Vehicle</th>
                      <th className="px-3 py-2.5">Customer & Order</th>
                      <th className="px-3 py-2.5 text-right">Dispatched</th>
                      <th className="px-3 py-2.5 text-center">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 bg-white">
                    {dispatchHistoryRows.map((row, idx) => (
                      <tr key={`${row.packJob.id}-${row.logIdx}-${idx}`} className="hover:bg-slate-50 transition">
                        <td className="px-3 py-2.5 font-bold text-slate-800 whitespace-nowrap">
                          {row.log.date}
                        </td>
                        <td className="px-3 py-2.5 font-mono font-black text-blue-800 whitespace-nowrap">
                          {row.log.invoiceNo}
                        </td>
                        <td className="px-3 py-2.5 font-mono font-bold text-slate-700 whitespace-nowrap">
                          {row.log.gtNo}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-bold text-slate-900">{row.packJob.customer}</div>
                          <div className="text-[10px] text-slate-500">
                            {row.packJob.id} — {row.packJob.kitType}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <div className="font-black text-emerald-700">
                            {(row.log.boxes || 0).toLocaleString()} Boxes
                          </div>
                          <div className="text-[10px] text-slate-500 font-bold">
                            {(row.log.pcs || 0).toLocaleString()} Pcs
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-center">
                          <div className="flex items-center justify-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                onOpenChallanModal({
                                  customer: row.packJob.customer,
                                  invoiceNo: row.log.invoiceNo,
                                  gtNo: row.log.gtNo,
                                  date: row.log.date,
                                  items: [
                                    {
                                      orderId: row.packJob.id,
                                      item: row.packJob.kitType,
                                      boxes: row.log.boxes,
                                      pcs: row.log.pcs
                                    }
                                  ],
                                  totalBoxes: row.log.boxes,
                                  userName: 'DISPATCH DESK'
                                })
                              }
                              className="px-2 py-1 bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-300 rounded-lg font-bold text-[11px] transition cursor-pointer"
                            >
                              Challan
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenEditDispatch(row.packJob, row.logIdx, row.log)}
                              className="px-2 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 rounded-lg font-bold text-[11px] transition inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" />
                              <span>Edit</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })()}

      {/* Edit Dispatch Entry Modal */}
      {editingDispatch && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEditedDispatch}
            className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl border border-slate-200 animate-in fade-in duration-150"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <Pencil className="w-5 h-5 text-amber-600" />
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900 m-0">Edit Completed Dispatch</h3>
                  <p className="text-[11px] text-slate-500 m-0">
                    {editingDispatch.packJob.id} — {editingDispatch.packJob.customer}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingDispatch(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Invoice / Bill No.</label>
                <input
                  type="text"
                  value={editInvoiceNo}
                  onChange={(e) => setEditInvoiceNo(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg font-bold text-slate-900 outline-none focus:border-teal-500"
                  required
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">GT / Vehicle No.</label>
                <input
                  type="text"
                  value={editGtNo}
                  onChange={(e) => setEditGtNo(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg font-bold text-slate-900 outline-none focus:border-teal-500"
                  required
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Dispatch Date</label>
                <input
                  type="date"
                  value={editDispatchDate}
                  onChange={(e) => setEditDispatchDate(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg font-bold text-slate-900 outline-none focus:border-teal-500"
                  required
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Dispatched Boxes</label>
                <input
                  type="number"
                  min={0}
                  value={editBoxes}
                  onChange={(e) => setEditBoxes(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg font-bold text-slate-900 outline-none focus:border-teal-500"
                  required
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setEditingDispatch(null)}
                className="px-4 py-2 border border-slate-300 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-xs font-extrabold shadow-xs cursor-pointer flex items-center gap-1"
              >
                <Check className="w-3.5 h-3.5" /> Save Changes
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
