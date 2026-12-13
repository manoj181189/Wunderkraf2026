import React, { useState } from 'react';
import {
  ArrowLeft,
  Package,
  Play,
  Pause,
  Square,
  Info,
  RotateCcw,
  Send,
  AlertTriangle,
  CheckCircle2,
  Plus,
  Minus,
  Trash2,
  Layers,
  Undo2,
  RefreshCw,
  Truck,
  Box,
  CornerDownLeft,
  ChevronRight,
  User,
  Clock,
  Check,
  PlusCircle,
  Wrench,
  Pencil,
  X
} from 'lucide-react';
import { FactoryState, Job, PackJob, ProductType, OperatorRunSlice, LogEntry } from '../../types';
import { DEPT_WORKERS, MACHINES } from '../../lib/constants';
import { getCurrentExpectedShift } from '../../lib/utils';
import { autoRegisterWorker } from '../../lib/workerUtils';
import { MachineBreakdownBanner } from '../MachineBreakdownBanner';
import { ShiftHandoverModal } from '../ShiftHandoverModal';

interface PackingViewProps {
  state: FactoryState;
  onBackToHub: () => void;
  onSaveState: (state: FactoryState) => void;
  onOpenHoldModal: (machineName: string) => void;
  onOpenOrderSpecModal: (orderId: string) => void;
  onOpenAttendModal?: (machineName: string) => void;
  currentUser?: { username: string; perms: string[] } | null;
}

export const PackingView: React.FC<PackingViewProps> = ({
  state,
  onBackToHub,
  onSaveState,
  onOpenHoldModal,
  onOpenOrderSpecModal,
  onOpenAttendModal,
  currentUser
}) => {
  const { packJobs, jobs, shiftConfig } = state;

  const packFloorWorkers = (state.floorWorkers || []).filter(w => w.department === 'Packing');
  const packWorkers = packFloorWorkers.length > 0
    ? Array.from(new Set(packFloorWorkers.map(w => w.name)))
    : Array.from(new Set(state.deptWorkers?.['Packing'] || ['Operator']));
  const currentSupervisor = currentUser?.username || 'pack_supervisor';

  const [selectedMachine, setSelectedMachine] = useState('Packing-1');
  const [shift, setShift] = useState<'DAY' | 'NIGHT'>(() => getCurrentExpectedShift(shiftConfig));
  const [packerName, setPackerName] = useState(packWorkers[0] || 'Operator');
  const [selectedHelpers, setSelectedHelpers] = useState<string[]>([]);
  const [helperInput, setHelperInput] = useState('');
  const [filterCust, setFilterCust] = useState('');
  const [selectedOrderId, setSelectedOrderId] = useState('');
  const [packedBoxesInput, setPackedBoxesInput] = useState('');

  // Selected crates to issue per Job ID: { [jobId: string]: number }
  const [selectedCratesToIssue, setSelectedCratesToIssue] = useState<Record<string, number>>({});

  // Return Crates Modal state
  const [isReturnModalOpen, setIsReturnModalOpen] = useState(false);
  const [returnJobId, setReturnJobId] = useState('');
  const [returnCratesQty, setReturnCratesQty] = useState(1);

  // Cancel & Revert Confirmation Modal state
  const [isCancelRevertModalOpen, setIsCancelRevertModalOpen] = useState(false);

  // Add More Crates to Running Packing Order Modal state
  const [isAddMoreCratesModalOpen, setIsAddMoreCratesModalOpen] = useState(false);
  const [addMoreCratesSelection, setAddMoreCratesSelection] = useState<Record<string, number>>({});

  // Quick In-line Hold Drawer state
  const [isHoldModalOpen, setIsHoldModalOpen] = useState(false);
  const [holdReasonSelection, setHoldReasonSelection] = useState('Mechanical Sealer / Tooling Fault');
  const [holdRemarks, setHoldRemarks] = useState('');

  // Shift Handover Modal state
  const [isShiftHandoverModalOpen, setIsShiftHandoverModalOpen] = useState(false);

  // Inline Toast Banner state
  const [toastBanner, setToastBanner] = useState<{ type: 'error' | 'success' | 'info'; message: string } | null>(null);
  const showToast = (message: string, type: 'error' | 'success' | 'info' = 'info') => {
    setToastBanner({ type, message });
    setTimeout(() => {
      setToastBanner((prev) => (prev?.message === message ? null : prev));
    }, 5500);
  };

  // Bottom Section Tab & Completed Order Edit Modal State
  const [bottomTab, setBottomTab] = useState<'COMPLETED' | 'RUNS'>('COMPLETED');
  const [editingPackOrder, setEditingPackOrder] = useState<PackJob | null>(null);
  const [editPackedBoxes, setEditPackedBoxes] = useState('');
  const [editPackStatus, setEditPackStatus] = useState<PackJob['status']>('Finished Packing');

  const handleOpenEditPackOrder = (pj: PackJob) => {
    setEditingPackOrder(pj);
    setEditPackedBoxes(String(pj.packedBoxes || 0));
    setEditPackStatus(pj.status);
  };

  const handleSaveEditedPackOrder = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPackOrder) return;

    const newPackedBoxes = Math.max(0, parseInt(editPackedBoxes, 10) || 0);
    const updatedPackJobs = packJobs.map((pj) => {
      if (pj.id !== editingPackOrder.id) return pj;
      return {
        ...pj,
        packedBoxes: newPackedBoxes,
        status: editPackStatus,
        machine: (editPackStatus === 'Running' || editPackStatus === 'Held') ? pj.machine : undefined
      };
    });

    const newLog: LogEntry = {
      jobId: editingPackOrder.id,
      product: editingPackOrder.kitType,
      stage: 'Packing',
      machine: 'PACK-EDIT',
      shift,
      action: `✏️ Packing Order Edited: ${editingPackOrder.customer} (${editingPackOrder.kitType}) -> Packed Boxes: ${newPackedBoxes}, Status: ${editPackStatus} | By ${currentSupervisor}`,
      worker: currentSupervisor,
      user: currentSupervisor,
      rawDate: new Date().toISOString().split('T')[0],
      timestamp: new Date().toLocaleString()
    };

    onSaveState({
      ...state,
      packJobs: updatedPackJobs,
      logs: [...(state.logs || []), newLog]
    });

    const savedId = editingPackOrder.id;
    setEditingPackOrder(null);
    showToast(`Updated Packing Order ${savedId}: ${newPackedBoxes} Boxes (${editPackStatus}).`, 'success');
  };

  // Active running or held packing jobs on this machine
  const activePackJobs = packJobs.filter(
    (pj) => pj.machine === selectedMachine && (pj.status === 'Running' || pj.status === 'Held')
  );

  const activeJob = activePackJobs[0];

  // Filter pending queue (strictly exclude finished or dispatched orders)
  let pendingOrders = packJobs.filter(
    (pj) =>
      pj.status === 'Pending Queue' ||
      pj.status === 'Partially Packed' ||
      ((pj.packedBoxes || 0) * pj.pcsPerBox < pj.orderQty &&
        pj.status !== 'Running' &&
        pj.status !== 'Held' &&
        pj.status !== 'Finished Packing' &&
        pj.status !== 'Partially Dispatched' &&
        pj.status !== '100% Dispatched & Closed')
  );

  if (filterCust) {
    pendingOrders = pendingOrders.filter((pj) => pj.customer === filterCust);
  }

  const completedPackOrders = packJobs.filter(
    (pj) =>
      pj.status === 'Finished Packing' ||
      pj.status === 'Partially Dispatched' ||
      pj.status === '100% Dispatched & Closed' ||
      (pj.packedBoxes || 0) > 0
  );

  const allHistoryRuns = React.useMemo(() => {
    const list: Array<{
      date: string;
      startTime?: string;
      endTime?: string;
      machine: string;
      shift: string;
      worker: string;
      helpers?: string[];
      boxesPacked: number;
      orderId: string;
      customer: string;
      kitType: string;
      pcsPerBox: number;
    }> = [];

    packJobs.forEach((pj) => {
      if (pj.historyRuns && pj.historyRuns.length > 0) {
        pj.historyRuns.forEach((run) => {
          list.push({
            date: run.date,
            startTime: run.startTime,
            endTime: run.endTime,
            machine: run.machine,
            shift: run.shift,
            worker: run.worker,
            helpers: run.helpers || [],
            boxesPacked: run.boxesPacked,
            orderId: pj.id,
            customer: pj.customer,
            kitType: pj.kitType,
            pcsPerBox: pj.pcsPerBox || 100
          });
        });
      }
    });

    return list.sort((a, b) => {
      const dateCompare = b.date.localeCompare(a.date);
      if (dateCompare !== 0) return dateCompare;
      return (b.endTime || '').localeCompare(a.endTime || '');
    });
  }, [packJobs]);

  const selectedOrder = packJobs.find((pj) => pj.id === selectedOrderId);

  // Helper to get items required for the selected order
  const getRequiredItemsList = (order: PackJob): string[] => {
    if (order.kitItems && order.kitItems.length > 0) {
      return order.kitItems;
    }
    return [order.kitType];
  };

  // Helper to get available QC jobs for a given product
  const getQcJobsForProduct = (product: string): Job[] => {
    return jobs.filter((j) => j.product === product && (j.availableQcCrates || 0) > 0);
  };

  // Handle setting crate quantity for a job ID
  const handleSetCrateQuantity = (jobId: string, qty: number, maxAvailable: number) => {
    const validQty = Math.max(0, Math.min(qty, maxAvailable));
    setSelectedCratesToIssue((prev) => {
      const next = { ...prev };
      if (validQty > 0) {
        next[jobId] = validQty;
      } else {
        delete next[jobId];
      }
      return next;
    });
  };

  // When selected order changes, auto-suggest 1 or 2 crates per required product if available
  const handleSelectOrder = (orderId: string) => {
    setSelectedOrderId(orderId);
    if (!orderId) {
      setSelectedCratesToIssue({});
      return;
    }

    const order = packJobs.find((pj) => pj.id === orderId);
    if (!order) return;

    const initialCrates: Record<string, number> = {};
    const items = getRequiredItemsList(order);

    items.forEach((item) => {
      if (item === 'Tissue') return;
      const matchedJobs = getQcJobsForProduct(item);
      if (matchedJobs.length > 0) {
        const candidate = matchedJobs[0];
        const count = Math.min(2, candidate.availableQcCrates || 1);
        if (count > 0) {
          initialCrates[candidate.id] = count;
        }
      }
    });

    setSelectedCratesToIssue(initialCrates);
  };

  // Calculate total crates currently selected to issue
  const totalCratesSelected = Object.values(selectedCratesToIssue).reduce((sum, c) => sum + c, 0);

  // ==========================================
  // ACTION: START PACKING RUN WITH ISSUED CRATES
  // ==========================================
  const handleStartPacking = (e: React.FormEvent) => {
    e.preventDefault();
    if (!packerName.trim()) {
      showToast('Mandatory: Packer Name is required!', 'error');
      return;
    }
    if (!selectedOrderId) {
      showToast('Please select a Customer Packing Order!', 'error');
      return;
    }

    if (activePackJobs.length > 0 && activeJob) {
      showToast(
        `Workstation ${selectedMachine} currently has ${activeJob.status === 'Held' ? 'HELD' : 'RUNNING'} Order [${activeJob.id}]. ${activeJob.status === 'Held' ? 'Resume or Delete & Revert it' : 'Complete or Hold it'} first!`,
        'error'
      );
      return;
    }

    const order = packJobs.find((pj) => pj.id === selectedOrderId);
    if (!order) return;

    // Deduct selected crates from jobs
    const updatedJobs = state.jobs.map((j) => {
      const issueCount = selectedCratesToIssue[j.id] || 0;
      if (issueCount > 0) {
        const newQc = Math.max(0, (j.availableQcCrates || 0) - issueCount);
        return {
          ...j,
          availableQcCrates: newQc
        };
      }
      return j;
    });

    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    // Build human-readable trace text of issued lots
    const issuedSummaryList = Object.entries(selectedCratesToIssue).map(([jId, crates]) => {
      const jobObj = state.jobs.find((j) => j.id === jId);
      return `${jId} (${jobObj?.product || 'Item'}): ${crates} Crates`;
    });
    const issuedSummaryText = issuedSummaryList.length > 0 ? issuedSummaryList.join(' | ') : 'Direct Feed';

    const updatedPackJobs = packJobs.map((pj) => {
      if (pj.id !== order.id) return pj;
      return {
        ...pj,
        machine: selectedMachine,
        shift,
        worker: packerName.trim().toUpperCase(),
        helpers: selectedHelpers,
        startTime: nowTime,
        status: 'Running' as const,
        holdReason: undefined,
        issuedCrates: { ...(pj.issuedCrates || {}), ...selectedCratesToIssue }
      };
    });

    const crewText = selectedHelpers.length > 0 ? ` [Helpers: ${selectedHelpers.join(', ')}]` : '';
    const newLog = {
      jobId: order.id,
      product: order.kitType,
      stage: 'Packing',
      machine: selectedMachine,
      shift,
      action: `▶️ Packing Started on ${selectedMachine} for ${order.customer} | Issued: [${issuedSummaryText}] | Team: ${packerName.toUpperCase()}${crewText}`,
      worker: packerName.toUpperCase(),
      user: 'pack_user',
      startTime: nowTime,
      rawDate: new Date().toISOString().split('T')[0],
      timestamp: new Date().toLocaleString()
    };

    let currentFloorWorkers = state.floorWorkers || [];
    let currentDeptWorkers = state.deptWorkers || {};

    const primaryReg = autoRegisterWorker(state, packerName, 'Packing', selectedMachine, shift);
    currentFloorWorkers = primaryReg.floorWorkers;
    currentDeptWorkers = primaryReg.deptWorkers;

    selectedHelpers.forEach((hName) => {
      const helperReg = autoRegisterWorker(
        { ...state, floorWorkers: currentFloorWorkers, deptWorkers: currentDeptWorkers },
        hName,
        'Packing',
        selectedMachine,
        shift
      );
      currentFloorWorkers = helperReg.floorWorkers;
      currentDeptWorkers = helperReg.deptWorkers;
    });

    onSaveState({
      ...state,
      jobs: updatedJobs,
      packJobs: updatedPackJobs,
      floorWorkers: currentFloorWorkers,
      deptWorkers: currentDeptWorkers,
      logs: [...state.logs, newLog]
    });

    setSelectedOrderId('');
    setSelectedCratesToIssue({});
    setSelectedHelpers([]);
    showToast(`Packing Started for Order ${order.id} on ${selectedMachine} (${issuedSummaryText}).`, 'success');
  };

  // ==========================================
  // ACTION: DYNAMICALLY MANAGE HELPERS / CREW
  // ==========================================
  const handleAddHelperToActiveJob = (hNameInput: string) => {
    if (!activeJob || !hNameInput.trim()) return;
    const hName = hNameInput.trim().toUpperCase();
    const currentHelpers = activeJob.helpers || [];
    if (currentHelpers.includes(hName)) {
      showToast(`Helper ${hName} is already assigned to this workstation!`, 'error');
      return;
    }
    const updatedHelpers = [...currentHelpers, hName];
    const updatedPackJobs = packJobs.map(pj => {
      if (pj.id === activeJob.id) {
        return { ...pj, helpers: updatedHelpers };
      }
      return pj;
    });

    const { floorWorkers, deptWorkers } = autoRegisterWorker(state, hName, 'Packing', selectedMachine, (activeJob.shift || shift) as "DAY" | "NIGHT");

    onSaveState({
      ...state,
      packJobs: updatedPackJobs,
      floorWorkers,
      deptWorkers
    });
    setHelperInput('');
  };

  const handleRemoveHelperFromActiveJob = (hName: string) => {
    if (!activeJob) return;
    const updatedHelpers = (activeJob.helpers || []).filter(h => h !== hName);
    const updatedPackJobs = packJobs.map(pj => {
      if (pj.id === activeJob.id) {
        return { ...pj, helpers: updatedHelpers };
      }
      return pj;
    });
    onSaveState({
      ...state,
      packJobs: updatedPackJobs
    });
  };

  // =========================================================================
  // ACTION: ADD MORE CRATES TO RUNNING PACKING ORDER (Add more crates to the same order)
  // =========================================================================
  const handleOpenAddMoreCratesModal = () => {
    if (!activeJob) return;
    const items = activeJob.kitItems || [activeJob.kitType];
    const initialAdd: Record<string, number> = {};
    items.forEach((item) => {
      const candidate = state.jobs.find(
        (j) => j.product === item && (j.availableQcCrates || 0) > 0
      );
      if (candidate) {
        initialAdd[candidate.id] = Math.min(2, candidate.availableQcCrates || 0);
      }
    });
    setAddMoreCratesSelection(initialAdd);
    setIsAddMoreCratesModalOpen(true);
  };

  const handleConfirmAddMoreCrates = () => {
    if (!activeJob) return;
    const totalToAdd = Object.values(addMoreCratesSelection).reduce((sum, c) => sum + (c || 0), 0);
    if (totalToAdd <= 0) {
      showToast('Please enter at least 1 crate to issue to this running order!', 'error');
      return;
    }

    // Check availability
    for (const [jId, count] of Object.entries(addMoreCratesSelection)) {
      if (count > 0) {
        const jObj = state.jobs.find((j) => j.id === jId);
        if (!jObj || (jObj.availableQcCrates || 0) < count) {
          showToast(`Insufficient stock for ${jObj?.product || jId}! Available: ${jObj?.availableQcCrates || 0} Crates.`, 'error');
          return;
        }
      }
    }

    // Deduct from jobs
    const updatedJobs = state.jobs.map((j) => {
      const count = addMoreCratesSelection[j.id] || 0;
      if (count > 0) {
        return {
          ...j,
          availableQcCrates: Math.max(0, (j.availableQcCrates || 0) - count)
        };
      }
      return j;
    });

    // Merge into activeJob.issuedCrates
    const mergedIssuedCrates = { ...(activeJob.issuedCrates || {}) };
    Object.entries(addMoreCratesSelection).forEach(([jId, count]) => {
      if (count > 0) {
        mergedIssuedCrates[jId] = (mergedIssuedCrates[jId] || 0) + count;
      }
    });

    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const summaryList = Object.entries(addMoreCratesSelection)
      .filter(([_, c]) => c > 0)
      .map(([jId, c]) => {
        const jObj = state.jobs.find((j) => j.id === jId);
        return `${jObj?.product || jId}: +${c} Crates`;
      });
    const summaryText = summaryList.join(', ');

    const updatedPackJobs = packJobs.map((pj) => {
      if (pj.id !== activeJob.id) return pj;
      return {
        ...pj,
        issuedCrates: mergedIssuedCrates
      };
    });

    const newLog = {
      jobId: activeJob.id,
      product: activeJob.kitType,
      stage: 'Packing',
      machine: selectedMachine,
      shift: activeJob.shift || shift,
      action: `➕ Added More Crates to Running Order [${activeJob.id}] on ${selectedMachine} | Added: [${summaryText}] | Total Crates Now: ${Object.values(mergedIssuedCrates).reduce((a, b) => a + b, 0)}`,
      worker: activeJob.worker || packerName,
      user: 'pack_user',
      startTime: nowTime,
      rawDate: new Date().toISOString().split('T')[0],
      timestamp: new Date().toLocaleString()
    };

    onSaveState({
      ...state,
      jobs: updatedJobs,
      packJobs: updatedPackJobs,
      logs: [...state.logs, newLog]
    });

    setIsAddMoreCratesModalOpen(false);
    setAddMoreCratesSelection({});
    showToast(`Added crates (${summaryText}) to running Order ${activeJob.id} on ${selectedMachine}.`, 'success');
  };

  // Helper to calculate limiting bottleneck material stock capacity on machine
  const getBottleneckCapacityForActiveJob = (order: PackJob, jobsList: Job[]) => {
    if (!order.issuedCrates || Object.keys(order.issuedCrates).length === 0) {
      return { maxPossiblePcs: Infinity, maxPossibleBoxes: Infinity, bottleneckItem: null, breakdown: [] };
    }

    const kitItems = order.kitItems && order.kitItems.length > 0 ? order.kitItems : [order.kitType];
    const pcsPerBox = order.pcsPerBox || 100;

    const itemPieceTotals: Record<string, number> = {};
    kitItems.forEach((item) => {
      if (item === 'Tissue') return;
      itemPieceTotals[item] = 0;
    });

    Object.entries(order.issuedCrates).forEach(([jId, cratesCount]) => {
      const jobObj = jobsList.find((j) => j.id === jId);
      if (jobObj && cratesCount > 0) {
        const prod = jobObj.product;
        // Calculate dynamic actual QC approved pieces per crate from completed QC batches:
        const qcBatches = (jobObj.runningBatches || []).filter(b => b.stage === 'QC' && b.status === 'Completed');
        const completedQcPieces = qcBatches.reduce((sum, b) => sum + (b.producedPieces || 0), 0);
        const completedQcCrates = qcBatches.reduce((sum, b) => sum + (b.producedQty || 0), 0);
        
        const pcsPerCrate = completedQcPieces > 0 && completedQcCrates > 0
          ? Math.round(completedQcPieces / completedQcCrates)
          : (jobObj.pcsPerCrateForming || state.crateCapacityMaster?.[prod]?.formingPcs || 7000);
          
        const totalPcsForJob = cratesCount * pcsPerCrate;

        if (itemPieceTotals[prod] !== undefined) {
          itemPieceTotals[prod] += totalPcsForJob;
        }
      }
    });

    let minPcs = Infinity;
    let bottleneckItem = '';
    const breakdownList: Array<{ item: string; totalIssuedPcs: number }> = [];

    Object.entries(itemPieceTotals).forEach(([item, totalPcs]) => {
      breakdownList.push({ item, totalIssuedPcs: totalPcs });
      if (totalPcs < minPcs) {
        minPcs = totalPcs;
        bottleneckItem = item;
      }
    });

    if (minPcs === Infinity) {
      return { maxPossiblePcs: Infinity, maxPossibleBoxes: Infinity, bottleneckItem: null, breakdown: breakdownList };
    }

    const maxBoxes = Math.floor(minPcs / pcsPerBox);

    return {
      maxPossiblePcs: minPcs,
      maxPossibleBoxes: maxBoxes,
      bottleneckItem,
      breakdown: breakdownList
    };
  };

  // =========================================================================
  // ACTION: PARTIAL FORWARD TO DISPATCH READY (MACHINE STAYS 100% RUNNING!)
  // =========================================================================
  const handlePartialForwardToDispatch = () => {
    if (!activeJob) {
      showToast('No active packing order to forward!', 'error');
      return;
    }
    const addBoxes = parseInt(packedBoxesInput, 10) || 0;
    if (addBoxes <= 0) {
      showToast('Please enter the number of packed boxes ready for partial forward (e.g. 5)!', 'error');
      return;
    }

    const newTotalBoxes = (activeJob.packedBoxes || 0) + addBoxes;

    // BOTTLENECK COMPONENT MASS BALANCE AUDIT CHECK:
    const bottleneckCap = getBottleneckCapacityForActiveJob(activeJob, state.jobs);
    if (bottleneckCap.bottleneckItem && isFinite(bottleneckCap.maxPossiblePcs)) {
      const newTotalPcs = newTotalBoxes * activeJob.pcsPerBox;
      if (newTotalPcs > bottleneckCap.maxPossiblePcs) {
        showToast(
          `Audit Block: QC Stock exceeded for ${bottleneckCap.bottleneckItem}! Max combo possible: ${bottleneckCap.maxPossibleBoxes} Boxes (${bottleneckCap.maxPossiblePcs.toLocaleString()} Kits). Issue more ${bottleneckCap.bottleneckItem} crates from QC Desk.`,
          'error'
        );
        return;
      }
    }

    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const isOrderQtyMet = newTotalBoxes * activeJob.pcsPerBox >= activeJob.orderQty;

    // Build raw material description for history run
    const issuedSummaryList = Object.entries(activeJob.issuedCrates || {}).map(
      ([jId, crates]) => `${jId}: ${crates} Crates`
    );
    const issuedSummaryText = issuedSummaryList.length > 0 ? issuedSummaryList.join(', ') : 'QC Stock';

    const historyRun = {
      runId: 'PR-' + Math.floor(1000 + Math.random() * 9000),
      machine: selectedMachine,
      shift: activeJob.shift || shift,
      worker: activeJob.worker || packerName,
      boxesPacked: addBoxes,
      startTime: activeJob.startTime || '',
      endTime: nowTime,
      date: new Date().toISOString().split('T')[0],
      issuedRawMaterial: issuedSummaryText,
      issuedCrates: activeJob.issuedCrates
    };

    // CRUCIAL FIX: Status REMAINS 'Running' so machine DOES NOT stop or finish!
    const updatedPackJobs = packJobs.map((pj) => {
      if (pj.id !== activeJob.id) return pj;
      return {
        ...pj,
        packedBoxes: newTotalBoxes,
        // Status remains 'Running' so the workstation remains active on this machine!
        status: 'Running' as const,
        machine: selectedMachine,
        historyRuns: [...(pj.historyRuns || []), historyRun]
      };
    });

    const newLog = {
      jobId: activeJob.id,
      product: activeJob.kitType,
      stage: 'Packing',
      machine: selectedMachine,
      shift: activeJob.shift,
      action: `📦 Partial Forwarded ${addBoxes} Boxes to Dispatch Ready for ${activeJob.customer} (Total Ready: ${newTotalBoxes} Boxes | Workstation continues RUNNING)`,
      worker: activeJob.worker,
      user: 'pack_user',
      startTime: activeJob.startTime,
      endTime: nowTime,
      rawDate: new Date().toISOString().split('T')[0],
      timestamp: new Date().toLocaleString()
    };

    onSaveState({
      ...state,
      packJobs: updatedPackJobs,
      logs: [...state.logs, newLog]
    });

    setPackedBoxesInput('');
    showToast(
      `Forwarded ${addBoxes} Boxes to Dispatch Ready! Total ready: ${newTotalBoxes} Boxes (${(newTotalBoxes * activeJob.pcsPerBox).toLocaleString()} Pcs). ${selectedMachine} stays RUNNING.`,
      'success'
    );
  };

  // ==========================================
  // ACTION: UN-ISSUE / RETURN CRATES BACK TO QC
  // ==========================================
  const handleReturnCratesToQc = () => {
    if (!activeJob) return;
    if (!returnJobId) {
      showToast('Please select which Job ID crate to return to QC stock!', 'error');
      return;
    }
    const currentIssued = activeJob.issuedCrates?.[returnJobId] || 0;
    if (returnCratesQty <= 0 || returnCratesQty > currentIssued) {
      showToast(`Invalid return quantity. Max issued for ${returnJobId} is ${currentIssued} crates.`, 'error');
      return;
    }

    // Add returned crates back to Job's availableQcCrates
    const updatedJobs = state.jobs.map((j) => {
      if (j.id === returnJobId) {
        return {
          ...j,
          availableQcCrates: (j.availableQcCrates || 0) + returnCratesQty
        };
      }
      return j;
    });

    // Update active packJob issuedCrates
    const newIssuedCrates = { ...(activeJob.issuedCrates || {}) };
    const remaining = currentIssued - returnCratesQty;
    if (remaining > 0) {
      newIssuedCrates[returnJobId] = remaining;
    } else {
      delete newIssuedCrates[returnJobId];
    }

    const updatedPackJobs = packJobs.map((pj) => {
      if (pj.id !== activeJob.id) return pj;
      return {
        ...pj,
        issuedCrates: newIssuedCrates
      };
    });

    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    const newLog = {
      jobId: activeJob.id,
      product: activeJob.kitType,
      stage: 'Packing',
      machine: selectedMachine,
      shift: activeJob.shift,
      action: `↩️ Un-Issued / Returned ${returnCratesQty} Crate(s) of [${returnJobId}] back to QC Inventory from ${selectedMachine}`,
      worker: activeJob.worker,
      user: 'pack_user',
      startTime: nowTime,
      rawDate: new Date().toISOString().split('T')[0],
      timestamp: new Date().toLocaleString()
    };

    onSaveState({
      ...state,
      jobs: updatedJobs,
      packJobs: updatedPackJobs,
      logs: [...state.logs, newLog]
    });

    const returnedId = returnJobId;
    const returnedQty = returnCratesQty;
    setIsReturnModalOpen(false);
    setReturnJobId('');
    setReturnCratesQty(1);
    showToast(`Returned ${returnedQty} Crate(s) of ${returnedId} back to QC Stock.`, 'success');
  };

  // =========================================================================
  // ACTION: CANCEL, REVERT & DELETE RUN (ALL RAW MATERIAL RETURNED TO QC!)
  // =========================================================================
  const handleConfirmCancelAndRevert = () => {
    if (!activeJob) return;

    // Return all issued crates back to their original jobs
    const issuedMap = activeJob.issuedCrates || {};
    let totalReturned = 0;

    const updatedJobs = state.jobs.map((j) => {
      const returnQty = issuedMap[j.id] || 0;
      if (returnQty > 0) {
        totalReturned += returnQty;
        return {
          ...j,
          availableQcCrates: (j.availableQcCrates || 0) + returnQty
        };
      }
      return j;
    });

    // Reset packJob machine assignment
    const updatedPackJobs = packJobs.map((pj) => {
      if (pj.id !== activeJob.id) return pj;
      return {
        ...pj,
        machine: undefined,
        status: (pj.packedBoxes || 0) > 0 ? ('Partially Packed' as const) : ('Pending Queue' as const),
        startTime: undefined,
        holdReason: undefined,
        issuedCrates: {}
      };
    });

    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    const newLog = {
      jobId: activeJob.id,
      product: activeJob.kitType,
      stage: 'Packing',
      machine: selectedMachine,
      shift: activeJob.shift,
      action: `❌ Canceled & Reverted Packing Run on ${selectedMachine} - All ${totalReturned} issued crates safely returned to QC Inventory`,
      worker: activeJob.worker,
      user: 'pack_user',
      startTime: nowTime,
      rawDate: new Date().toISOString().split('T')[0],
      timestamp: new Date().toLocaleString()
    };

    onSaveState({
      ...state,
      jobs: updatedJobs,
      packJobs: updatedPackJobs,
      logs: [...state.logs, newLog]
    });

    setIsCancelRevertModalOpen(false);
    setPackedBoxesInput('');
    showToast(`Run Canceled & Reverted! Returned ${totalReturned} crates to QC stock; ${selectedMachine} is now IDLE.`, 'info');
  };

  // ==========================================
  // ACTION: HOLD MACHINE WITH REASON & ALERT
  // ==========================================
  const handleConfirmHoldStation = () => {
    if (!activeJob) return;
    const holdDesc = holdRemarks ? `${holdReasonSelection}: ${holdRemarks}` : holdReasonSelection;
    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    const updatedPackJobs = packJobs.map((pj) => {
      if (pj.id !== activeJob.id) return pj;
      return {
        ...pj,
        status: 'Held' as const,
        holdReason: holdDesc
      };
    });

    const newLog = {
      jobId: activeJob.id,
      product: activeJob.kitType,
      stage: 'Station Hold',
      machine: selectedMachine,
      shift: activeJob.shift,
      action: `⏸️ Machine Paused / HELD on ${selectedMachine} (${holdDesc}) [Maintenance Notified]`,
      worker: activeJob.worker,
      user: 'pack_user',
      startTime: nowTime,
      rawDate: new Date().toISOString().split('T')[0],
      timestamp: new Date().toLocaleString()
    };

    onSaveState({
      ...state,
      packJobs: updatedPackJobs,
      logs: [...state.logs, newLog]
    });

    setIsHoldModalOpen(false);
    setHoldRemarks('');
    showToast(`Station ${selectedMachine} placed on HOLD (${holdDesc}).`, 'info');
  };

  // ==========================================
  // ACTION: RESUME RUN
  // ==========================================
  const handleResumePacking = () => {
    if (!activeJob) {
      showToast('No active packing order to resume!', 'error');
      return;
    }
    if (activeJob.status === 'Running') {
      showToast('Order is already running.', 'info');
      return;
    }

    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const nowIso = new Date().toISOString();

    const updatedPackJobs = packJobs.map((pj) => {
      if (pj.id !== activeJob.id) return pj;
      return {
        ...pj,
        status: 'Running' as const,
        holdReason: undefined
      };
    });

    // Clear any active readyAlerts or incidents for this machine
    const updatedIncidents = (state.maintenanceIncidents || []).map((inc) => {
      if (inc.machine === selectedMachine && (inc.status === 'REPAIRED_READY' || inc.status === 'OPEN' || inc.status === 'IN_PROGRESS')) {
        return {
          ...inc,
          status: 'ACKNOWLEDGED' as const,
          acknowledgedAt: nowIso
        };
      }
      return inc;
    });
    const updatedReadyAlerts = (state.machineReadyAlerts || []).filter(
      (a) => a.machine !== selectedMachine
    );

    const newLog = {
      jobId: activeJob.id,
      product: activeJob.kitType,
      stage: 'Packing',
      machine: selectedMachine,
      shift: activeJob.shift,
      action: `▶️ Packing Resumed to RUNNING | Team: ${activeJob.worker}`,
      worker: activeJob.worker,
      user: 'pack_user',
      startTime: nowTime,
      rawDate: new Date().toISOString().split('T')[0],
      timestamp: new Date().toLocaleString()
    };

    onSaveState({
      ...state,
      packJobs: updatedPackJobs,
      maintenanceIncidents: updatedIncidents,
      machineReadyAlerts: updatedReadyAlerts,
      logs: [...state.logs, newLog]
    });

    showToast(`Order ${activeJob.id} resumed to RUNNING on ${selectedMachine}.`, 'success');
  };

  // ==========================================
  // ACTION: ATOMIC SHIFT HANDOVER
  // ==========================================
  const handleConfirmShiftHandover = (handoverData: {
    relievedByOperator: string;
    nextShift: 'DAY' | 'NIGHT' | string;
    handoverTime: string;
    meterReading: number;
    sliceProducedQty: number;
    sliceProducedPieces?: number;
    sliceScrapQty: number;
    handoverNotes: string;
  }) => {
    if (!activeJob) return;

    const newSlice: OperatorRunSlice = {
      sliceId: `SLICE-PACK-${Date.now()}`,
      operator: activeJob.worker || packerName,
      relievedByOperator: handoverData.relievedByOperator,
      shift: activeJob.shift || shift,
      startTime: activeJob.startTime || '',
      handoverTime: handoverData.handoverTime,
      endMeterReading: handoverData.meterReading,
      strokeCount: handoverData.meterReading,
      producedQty: handoverData.sliceProducedQty,
      scrapQty: handoverData.sliceScrapQty,
      notes: handoverData.handoverNotes,
      handoverConfirmed: true
    };

    const updatedPackJobs = packJobs.map((pj) => {
      if (pj.id !== activeJob.id) return pj;
      return {
        ...pj,
        worker: handoverData.relievedByOperator,
        shift: handoverData.nextShift as any,
        packedBoxes: (pj.packedBoxes || 0) + handoverData.sliceProducedQty,
        slices: [...(pj.slices || []), newSlice]
      };
    });

    const handoverLog: LogEntry = {
      jobId: activeJob.id,
      product: activeJob.kitType,
      stage: 'Packing',
      machine: selectedMachine,
      shift: handoverData.nextShift,
      action: `🔄 Shift Handover: Packer [${activeJob.worker || packerName}] handed over active order [${activeJob.id}] to [${handoverData.relievedByOperator}] (${handoverData.nextShift}). Locked slice: ${handoverData.sliceProducedQty} Boxes, ${handoverData.sliceScrapQty} Damaged Pcs, Meter/Counter: ${handoverData.meterReading || 'N/A'}.`,
      worker: handoverData.relievedByOperator,
      user: 'pack_supervisor',
      rawDate: new Date().toISOString().split('T')[0],
      timestamp: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })
    };

    const { floorWorkers, deptWorkers } = autoRegisterWorker(state, handoverData.relievedByOperator, 'Packing', selectedMachine, handoverData.nextShift as any);

    onSaveState({
      ...state,
      packJobs: updatedPackJobs,
      floorWorkers,
      deptWorkers,
      logs: [handoverLog, ...(state.logs || [])]
    });

    setPackedBoxesInput('');
    setPackerName(handoverData.relievedByOperator);
    setShift(handoverData.nextShift as any);
    setIsShiftHandoverModalOpen(false);
    showToast(`Shift Handover complete: transferred Order ${activeJob.id} to ${handoverData.relievedByOperator} (${handoverData.sliceProducedQty} Boxes locked).`, 'success');
  };

  // ==========================================
  // ACTION: COMPLETE AND FINISH PACKING ORDER
  // ==========================================
  const handleFinishPacking = () => {
    if (!activeJob) {
      showToast('No active packing order to finish!', 'error');
      return;
    }
    const addBoxes = parseInt(packedBoxesInput, 10) || 0;
    const newTotalBoxes = (activeJob.packedBoxes || 0) + addBoxes;

    if (newTotalBoxes <= 0) {
      showToast('Please enter boxes packed during this session!', 'error');
      return;
    }

    // BOTTLENECK COMPONENT MASS BALANCE AUDIT CHECK:
    const bottleneckCap = getBottleneckCapacityForActiveJob(activeJob, state.jobs);
    if (bottleneckCap.bottleneckItem && isFinite(bottleneckCap.maxPossiblePcs)) {
      const newTotalPcs = newTotalBoxes * activeJob.pcsPerBox;
      if (newTotalPcs > bottleneckCap.maxPossiblePcs) {
        showToast(
          `Audit Block: QC Stock exceeded for ${bottleneckCap.bottleneckItem}! Max combo possible: ${bottleneckCap.maxPossibleBoxes} Boxes (${bottleneckCap.maxPossiblePcs.toLocaleString()} Kits). Issue more ${bottleneckCap.bottleneckItem} crates first.`,
          'error'
        );
        return;
      }
    }

    const stopTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const isCompleted = newTotalBoxes * activeJob.pcsPerBox >= activeJob.orderQty;

    const issuedSummaryList = Object.entries(activeJob.issuedCrates || {}).map(
      ([jId, crates]) => `${jId}: ${crates} Crates`
    );
    const issuedSummaryText = issuedSummaryList.length > 0 ? issuedSummaryList.join(', ') : 'QC Stock';

    const historyRun = addBoxes > 0 ? {
      runId: 'PR-' + Math.floor(1000 + Math.random() * 9000),
      machine: selectedMachine,
      shift: activeJob.shift || shift,
      worker: activeJob.worker || packerName,
      helpers: activeJob.helpers || [],
      boxesPacked: addBoxes,
      startTime: activeJob.startTime || '',
      endTime: stopTime,
      date: new Date().toISOString().split('T')[0],
      issuedRawMaterial: issuedSummaryText,
      issuedCrates: activeJob.issuedCrates
    } : null;

    let totalReturnedCrates = 0;
    const returnedByJobId: Record<string, number> = {};
    if (isCompleted && activeJob.issuedCrates) {
      const totalPcsNeeded = newTotalBoxes * activeJob.pcsPerBox;
      // Group issued jobs by product so multiple jobs for the same item don't double-count demand
      const jobsByProduct: Record<string, { job: Job; cratesIssued: number; formCapacity: number }[]> = {};
      Object.entries(activeJob.issuedCrates).forEach(([jId, cratesIssued]) => {
        if (!cratesIssued || cratesIssued <= 0) return;
        const matchedJob = state.jobs.find((j) => j.id === jId);
        if (!matchedJob) return;
        const qcBatches = (matchedJob.runningBatches || []).filter((b) => b.stage === 'QC' && b.status === 'Completed');
        const completedQcPieces = qcBatches.reduce((sum, b) => sum + (b.producedPieces || 0), 0);
        const completedQcCrates = qcBatches.reduce((sum, b) => sum + (b.producedQty || 0), 0);
        const formCapacity = completedQcPieces > 0 && completedQcCrates > 0
          ? Math.round(completedQcPieces / completedQcCrates)
          : (matchedJob.pcsPerCrateForming || state.crateCapacityMaster?.[matchedJob.product]?.formingPcs || 7000);
        if (!jobsByProduct[matchedJob.product]) jobsByProduct[matchedJob.product] = [];
        jobsByProduct[matchedJob.product].push({ job: matchedJob, cratesIssued, formCapacity });
      });

      Object.values(jobsByProduct).forEach((entries) => {
        const totalCratesIssuedForProd = entries.reduce((sum, e) => sum + e.cratesIssued, 0);
        const avgCapacity = entries[0]?.formCapacity || 7000;
        const cratesNeededForProd = Math.ceil(totalPcsNeeded / avgCapacity);
        let remainingToReturn = Math.max(0, totalCratesIssuedForProd - cratesNeededForProd);
        // Return excess crates starting from the last issued jobs
        for (let idx = entries.length - 1; idx >= 0 && remainingToReturn > 0; idx--) {
          const entry = entries[idx];
          const ret = Math.min(entry.cratesIssued, remainingToReturn);
          if (ret > 0) {
            returnedByJobId[entry.job.id] = ret;
            remainingToReturn -= ret;
            totalReturnedCrates += ret;
          }
        }
      });
    }

    const updatedJobs = state.jobs.map((j) => {
      const unusedCrates = returnedByJobId[j.id] || 0;
      if (unusedCrates > 0) {
        return {
          ...j,
          availableQcCrates: (j.availableQcCrates || 0) + unusedCrates
        };
      }
      return j;
    });

    const updatedPackJobs = packJobs.map((pj) => {
      if (pj.id !== activeJob.id) return pj;
      return {
        ...pj,
        packedBoxes: newTotalBoxes,
        status: isCompleted ? ('Finished Packing' as const) : ('Partially Packed' as const),
        machine: isCompleted ? undefined : selectedMachine,
        endTime: stopTime,
        historyRuns: historyRun ? [...(pj.historyRuns || []), historyRun] : (pj.historyRuns || [])
      };
    });

    let packActionText = `⏹️ Finished Packing Run: ${addBoxes > 0 ? addBoxes : newTotalBoxes} Boxes for ${activeJob.customer} (Total Done: ${newTotalBoxes} Boxes / ${(
      newTotalBoxes * activeJob.pcsPerBox
    ).toLocaleString()} Pcs)`;
    if (totalReturnedCrates > 0) {
      packActionText += ` | Auto-Returned ${totalReturnedCrates} Unused Crates to QC Stock`;
    }

    const newLog = {
      jobId: activeJob.id,
      product: activeJob.kitType,
      stage: 'Packing',
      machine: selectedMachine,
      shift: activeJob.shift,
      action: packActionText,
      worker: activeJob.worker,
      user: 'pack_user',
      startTime: activeJob.startTime,
      endTime: stopTime,
      rawDate: new Date().toISOString().split('T')[0],
      timestamp: new Date().toLocaleString()
    };

    const updatedProductionPlans = (state.productionPlans || []).map((plan) => {
      if (isCompleted && (plan.id === activeJob.id || plan.jobId === activeJob.id || plan.id === activeJob.planId)) {
        return {
          ...plan,
          status: 'Completed' as const
        };
      }
      return plan;
    });

    onSaveState({
      ...state,
      jobs: updatedJobs,
      packJobs: updatedPackJobs,
      productionPlans: updatedProductionPlans,
      logs: [...state.logs, newLog]
    });

    setPackedBoxesInput('');
    showToast(
      `Packing Completed for ${activeJob.customer}: ${newTotalBoxes} Boxes (${(newTotalBoxes * activeJob.pcsPerBox).toLocaleString()} Pcs) — ${isCompleted ? 'Ready for Dispatch' : 'Partially Packed'}.`,
      'success'
    );
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 shadow-xs mb-6 max-w-5xl mx-auto space-y-6">
      {toastBanner && (
        <div
          className={`sticky top-2 z-40 px-4 py-3 rounded-xl border shadow-md flex items-center justify-between gap-3 text-xs font-extrabold ${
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

      {/* Header */}
      <div className="flex items-center justify-between border-b border-slate-100 pb-3 flex-wrap gap-2">
        <button
          onClick={onBackToHub}
          className="flex items-center gap-1.5 text-xs font-bold text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 px-3 py-1.5 rounded-lg transition cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Main Menu</span>
        </button>
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center font-bold">
            <Package className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-extrabold text-[#1a365d] uppercase tracking-wide m-0">
              5. Packing & Combo Kitting Desk
            </h3>
            <p className="text-[11px] text-slate-500 m-0">
              Live Workstation Floor, QC Crate Issuance & Partial Dispatch Forwarding
            </p>
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* VISUAL WORKSTATION FLOOR SELECTOR (Machine Floor Dashboard Cards) */}
      {/* ========================================================================= */}
      <div>
        <div className="flex items-center justify-between mb-2.5">
          <label className="text-xs font-extrabold text-slate-800 uppercase tracking-wide flex items-center gap-1.5">
            <Package className="w-4 h-4 text-emerald-600" />
            1. Select Packing Workstation (Select Machine):
          </label>
          <span className="text-[11px] font-bold text-slate-500">
            Click on any station to view its live status & operate
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
          {MACHINES['Packing'].map((mName) => {
            const mActiveJob = packJobs.find(
              (pj) => pj.machine === mName && (pj.status === 'Running' || pj.status === 'Held')
            );
            const isSelected = selectedMachine === mName;

            const activeInc = (state.maintenanceIncidents || []).find(
              (inc) => inc.machine === mName && (inc.status === 'OPEN' || inc.status === 'IN_PROGRESS')
            );
            const isUnderRepair = activeInc?.status === 'IN_PROGRESS';
            const isOpenDown = activeInc?.status === 'OPEN';

            let statusBadge = (
              <span className="text-[10px] font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md">
                ⚪ IDLE
              </span>
            );

            if (isUnderRepair) {
              statusBadge = (
                <span className="text-[10px] font-extrabold text-amber-800 bg-amber-100 border border-amber-300 px-2 py-0.5 rounded-md flex items-center gap-1 animate-pulse">
                  <Wrench className="w-2.5 h-2.5" /> REPAIRING
                </span>
              );
            } else if (isOpenDown || mActiveJob?.status === 'Held') {
              statusBadge = (
                <span className="text-[10px] font-extrabold text-red-800 bg-red-100 border border-red-300 px-2 py-0.5 rounded-md flex items-center gap-1 animate-pulse">
                  <Pause className="w-2.5 h-2.5 fill-red-600" /> DOWN
                </span>
              );
            } else if (mActiveJob?.status === 'Running') {
              statusBadge = (
                <span className="text-[10px] font-extrabold text-emerald-800 bg-emerald-100 border border-emerald-300 px-2 py-0.5 rounded-md flex items-center gap-1 animate-pulse">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-600"></span> RUNNING
                </span>
              );
            }

            return (
              <button
                key={mName}
                type="button"
                onClick={() => setSelectedMachine(mName)}
                className={`text-left p-3 rounded-xl border transition-all cursor-pointer relative flex flex-col justify-between ${
                  isSelected
                    ? isUnderRepair
                      ? 'border-amber-500 bg-amber-50/70 ring-2 ring-amber-400/40 shadow-sm'
                      : isOpenDown
                      ? 'border-red-500 bg-red-50/70 ring-2 ring-red-400/40 shadow-sm'
                      : 'border-blue-600 bg-blue-50/70 ring-2 ring-blue-500/40 shadow-sm'
                    : isUnderRepair
                    ? 'border-amber-300 bg-amber-50/40 hover:bg-amber-50'
                    : isOpenDown
                    ? 'border-red-300 bg-red-50/40 hover:bg-red-50'
                    : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between mb-1.5">
                  <span className={`font-extrabold text-xs ${isSelected ? 'text-blue-900' : 'text-slate-800'}`}>
                    {mName}
                  </span>
                  {statusBadge}
                </div>

                {isUnderRepair && (
                  <div className="mb-1.5 p-1 bg-amber-100/90 border border-amber-300 rounded text-[10px] text-amber-950 font-bold">
                    👨‍🔧 {activeInc?.technicianName}
                  </div>
                )}

                {isOpenDown && !isUnderRepair && (
                  <div className="mb-1.5 p-1 bg-red-100/90 border border-red-300 rounded text-[10px] text-red-950 font-bold truncate">
                    ⚠️ {activeInc?.reason || 'Down'}
                  </div>
                )}

                {mActiveJob ? (
                  <div className="space-y-0.5 text-[10px]">
                    <div className="font-extrabold text-blue-950 truncate">{mActiveJob.id}</div>
                    <div className="text-slate-600 font-semibold truncate">{mActiveJob.customer}</div>
                    <div className="text-emerald-700 font-bold">
                      {mActiveJob.packedBoxes || 0} Boxes ({mActiveJob.kitType})
                    </div>
                  </div>
                ) : !isUnderRepair && !isOpenDown ? (
                  <div className="text-[10px] text-slate-400 italic py-1">Ready for next job</div>
                ) : null}

                {isSelected && (
                  <div className="mt-2 pt-1 border-t border-blue-200/80 flex items-center justify-between text-[10px] font-extrabold text-blue-700">
                    <span>Active Screen</span>
                    <Check className="w-3 h-3 text-blue-700" />
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Selected Machine Breakdown & Technician Attendance Banner */}
      <MachineBreakdownBanner
        machineName={selectedMachine}
        state={state}
        onOpenAttendModal={onOpenAttendModal || onOpenHoldModal}
        onOpenHoldModal={onOpenHoldModal}
        onResume={handleResumePacking}
      />

      {/* ======================================================== */}
      {/* ACTIVE RUNNING / PAUSED PACKING ORDER ON WORKSTATION CARD */}
      {/* ======================================================== */}
      <div className="pt-2">
        <div className="flex items-center justify-between mb-3">
          <h4 className="text-xs font-extrabold text-slate-800 uppercase tracking-wide flex items-center gap-1.5 m-0">
            <Layers className="w-4 h-4 text-blue-600" />
            Active Workstation Status: [{selectedMachine}]
          </h4>
          {activeJob && (
            <span
              className={`text-[11px] font-extrabold px-3 py-1 rounded-full flex items-center gap-1 ${
                activeJob.status === 'Held'
                  ? 'bg-orange-100 text-orange-800 border border-orange-300'
                  : 'bg-emerald-100 text-emerald-800 border border-emerald-300 animate-pulse'
              }`}
            >
              {activeJob.status === 'Held' ? (
                <>
                  <Pause className="w-3 h-3 fill-orange-700" /> HELD / PAUSED
                </>
              ) : (
                <>
                  <Play className="w-3 h-3 fill-emerald-700" /> ACTIVE RUNNING
                </>
              )}
            </span>
          )}
        </div>

        {activeJob ? (
          <div className="space-y-4">
            {/* Live Station Card */}
            <div className="p-4 bg-gradient-to-br from-slate-50 to-blue-50/40 border border-slate-200 rounded-xl space-y-3 text-xs shadow-2xs">
              <div className="flex items-center justify-between border-b border-slate-200/80 pb-2.5 flex-wrap gap-2">
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">Current Active Order:</span>
                  <span className="font-extrabold text-base text-blue-950">
                    {activeJob.id} — <span className="text-slate-800">{activeJob.customer}</span>
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">Kit & Rate:</span>
                  <span className="font-bold text-slate-800">
                    {activeJob.kitType} ({activeJob.pcsPerBox} Pcs/Box)
                  </span>
                </div>
              </div>

              {/* ACTIVE ISSUED CRATES & LOTS TRACEABILITY BANNER */}
              <div className="bg-white p-3 rounded-xl border border-amber-200 shadow-2xs">
                <div className="flex items-center justify-between mb-1.5 flex-wrap gap-1">
                  <span className="font-bold text-amber-950 text-xs flex items-center gap-1.5">
                    <Box className="w-3.5 h-3.5 text-amber-600" />
                    Issued Raw Material (QC Crates & Lots on Machine):
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleOpenAddMoreCratesModal}
                      className="text-[10px] font-extrabold text-blue-800 hover:text-blue-950 bg-blue-100 hover:bg-blue-200 px-2 py-0.5 rounded cursor-pointer transition flex items-center gap-1 shadow-2xs"
                    >
                      <PlusCircle className="w-3 h-3" />
                      <span>+ Add More Crates (Add More Crates)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsReturnModalOpen(true)}
                      className="text-[10px] font-bold text-amber-800 hover:text-amber-950 bg-amber-100 hover:bg-amber-200 px-2 py-0.5 rounded cursor-pointer transition flex items-center gap-1"
                    >
                      <Undo2 className="w-3 h-3" />
                      <span>Return Leftover</span>
                    </button>
                  </div>
                </div>

                {activeJob.issuedCrates && Object.keys(activeJob.issuedCrates).length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(activeJob.issuedCrates).map(([jId, crates]) => {
                      const jobObj = state.jobs.find((j) => j.id === jId);
                      return (
                        <div
                          key={jId}
                          className="bg-amber-50 border border-amber-300 text-amber-900 px-2.5 py-1 rounded-lg text-xs font-bold flex items-center gap-1.5"
                        >
                          <span className="text-blue-900 font-extrabold">{jId}</span>
                          <span className="text-slate-600">({jobObj?.product || 'Item'}):</span>
                          <span className="bg-amber-200/80 px-1.5 py-0.2 rounded text-amber-950 font-black">
                            {crates} Crates
                          </span>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="text-[11px] text-slate-500 italic">
                    Raw Material Feed: Standard QC Stock assigned
                  </div>
                )}
              </div>

              {/* COMBO KITTING MATERIAL STOCK & BOTTLENECK GAUGE */}
              {(() => {
                const cap = getBottleneckCapacityForActiveJob(activeJob, state.jobs);
                if (!cap.bottleneckItem || !isFinite(cap.maxPossiblePcs)) return null;

                const curPackedPcs = (activeJob.packedBoxes || 0) * activeJob.pcsPerBox;
                const isExhausted = curPackedPcs >= cap.maxPossiblePcs;

                return (
                  <div className={`p-3 rounded-xl border space-y-2 ${isExhausted ? 'bg-rose-50 border-rose-300' : 'bg-indigo-50/80 border-indigo-200 shadow-2xs'}`}>
                    <div className="flex items-center justify-between flex-wrap gap-1">
                      <span className="font-extrabold text-xs text-indigo-950 flex items-center gap-1.5">
                        <Layers className="w-4 h-4 text-indigo-600" />
                        Combo Kit Material Stock & Limiting Component Gauge:
                      </span>
                      <span className={`text-[10px] font-black px-2.5 py-0.5 rounded-full ${isExhausted ? 'bg-rose-200 text-rose-900 border border-rose-300 animate-pulse' : 'bg-indigo-100 text-indigo-900'}`}>
                        {isExhausted ? '⚠️ QC STOCK EXHAUSTED (BOTTLENECK HARD STOP)' : `Max Combo Kits Capacity: ${cap.maxPossiblePcs.toLocaleString()} Kits (${cap.maxPossibleBoxes} Boxes)`}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {cap.breakdown.map((b) => {
                        const isBottleneck = b.item === cap.bottleneckItem;
                        return (
                          <div key={b.item} className={`p-2 rounded-lg border text-xs font-bold ${isBottleneck ? 'bg-amber-100/90 border-amber-300 text-amber-950 shadow-2xs' : 'bg-white border-slate-200 text-slate-800'}`}>
                            <div className="flex items-center justify-between">
                              <span>{b.item}:</span>
                              {isBottleneck && <span className="text-[9px] font-black bg-amber-300 text-amber-950 px-1 rounded uppercase">BOTTLENECK ITEM</span>}
                            </div>
                            <div className="text-sm font-black mt-0.5">{b.totalIssuedPcs.toLocaleString()} Pcs</div>
                          </div>
                        );
                      })}
                    </div>

                    {isExhausted && (
                      <div className="text-[11px] font-bold text-rose-900 bg-rose-100 border border-rose-300 p-2 rounded-lg flex items-center gap-1.5">
                        <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                        <span>Notice: Limiting component [{cap.bottleneckItem}] is exhausted ({cap.maxPossiblePcs.toLocaleString()} Pcs packed). Issue more [{cap.bottleneckItem}] crates from QC Desk to pack additional boxes!</span>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* ACTIVE WORKSTATION CREW PANEL */}
              <div className="bg-slate-50 p-3.5 border border-slate-200 rounded-xl space-y-2">
                <div className="flex items-center justify-between flex-wrap gap-1 border-b border-slate-200 pb-1.5">
                  <span className="font-extrabold text-xs text-slate-800 flex items-center gap-1.5">
                    <User className="w-4 h-4 text-purple-600" />
                    Active Workstation Crew:
                  </span>
                  <span className="text-[10px] text-slate-400 font-semibold">
                    1 Lead Packer + {activeJob.helpers?.length || 0} Helpers
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {/* Lead Operator Tag */}
                  <div className="bg-purple-100 border border-purple-300 text-purple-900 px-2.5 py-1 rounded-lg font-black flex items-center gap-1">
                    <span>👑 Lead:</span>
                    <span>{activeJob.worker}</span>
                  </div>

                  {/* Helpers list */}
                  {activeJob.helpers && activeJob.helpers.map((hName, hIdx) => (
                    <div key={`${hName}-${hIdx}`} className="bg-slate-200 border border-slate-300 text-slate-800 px-2.5 py-1 rounded-lg font-bold flex items-center gap-1.5 shadow-2xs">
                      <span>👤 {hName}</span>
                      <button
                        type="button"
                        onClick={() => handleRemoveHelperFromActiveJob(hName)}
                        className="text-slate-400 hover:text-red-600 font-bold transition text-[10px] px-0.5 cursor-pointer"
                        title={`Remove helper ${hName}`}
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>

                {/* Inline Add Helper Form */}
                <div className="flex items-center gap-1.5 pt-1">
                  <input
                    type="text"
                    list="crewHelperList"
                    placeholder="Type helper name to add..."
                    value={helperInput}
                    onChange={(e) => setHelperInput(e.target.value)}
                    className="flex-1 px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-semibold outline-none"
                  />
                  <datalist id="crewHelperList">
                    {Array.from(
                      new Set(
                        packFloorWorkers
                          .map(w => w.name)
                          .filter(name => name !== activeJob.worker && !(activeJob.helpers || []).includes(name))
                      )
                    ).map((wName, idx) => (
                      <option key={`${wName}-${idx}`} value={wName} />
                    ))}
                  </datalist>
                  <button
                    type="button"
                    onClick={() => handleAddHelperToActiveJob(helperInput)}
                    className="px-3 py-1.5 bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold rounded-lg cursor-pointer transition shadow-2xs"
                  >
                    + Add Helper
                  </button>
                </div>
              </div>

              {/* Stats Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-slate-700 bg-white/70 p-2.5 rounded-lg border border-slate-200">
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">Operator:</span>
                  <b>{activeJob.worker}</b> ({activeJob.shift || 'DAY'})
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">Start Time:</span>
                  <b>{activeJob.startTime || '-'}</b>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">Order Target:</span>
                  <b>{activeJob.orderQty.toLocaleString()} Pcs</b>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">Packed So Far:</span>
                  <b className="text-emerald-700">{activeJob.packedBoxes || 0} Boxes</b> (
                  {((activeJob.packedBoxes || 0) * activeJob.pcsPerBox).toLocaleString()} Pcs)
                </div>
              </div>

              {activeJob.holdReason && (
                <div className="text-orange-900 font-bold bg-orange-100 border border-orange-300 p-2 rounded-lg flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-orange-700 shrink-0" />
                  <span>Station On HOLD Reason: {activeJob.holdReason}</span>
                </div>
              )}

              {/* Slices History Banner */}
              {activeJob.slices && activeJob.slices.length > 0 && (
                <div className="bg-blue-50/90 border border-blue-200 p-2.5 rounded-lg flex items-center justify-between flex-wrap gap-2 text-xs">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-black text-blue-950 uppercase text-[10px]">
                      Prior Shift Slices ({activeJob.slices.length}):
                    </span>
                    {activeJob.slices.map((sl, sIdx) => (
                      <span key={sIdx} className="bg-white px-2 py-0.5 rounded border border-blue-200 text-[11px] font-bold text-blue-900">
                        {sl.operator} ({sl.producedQty} Boxes)
                      </span>
                    ))}
                    <span className="text-slate-400">➔</span>
                    <span className="bg-emerald-100 text-emerald-900 px-2 py-0.5 rounded font-extrabold text-[11px] border border-emerald-300">
                      Active: {activeJob.worker}
                    </span>
                  </div>
                  <span className="text-[10px] text-blue-700 font-bold bg-blue-100 px-2 py-0.5 rounded">
                    Continuous Mid-Batch Handover Active
                  </span>
                </div>
              )}
            </div>

            {/* Boxes Packed Input & Partial Forward Action */}
            <div className="bg-slate-50 border border-slate-200 p-4 rounded-xl space-y-2.5">
              <label className="block text-xs font-extrabold text-emerald-800 uppercase">
                Boxes Packed in Current Session / Run (Boxes Ready):
              </label>
              <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
                <input
                  type="number"
                  min={1}
                  value={packedBoxesInput}
                  onChange={(e) => setPackedBoxesInput(e.target.value)}
                  placeholder="e.g. 5 Boxes ready"
                  className="flex-1 min-w-[140px] px-3 py-2 bg-white border border-emerald-300 rounded-lg text-xs font-bold text-slate-900 outline-none"
                />
                <button
                  type="button"
                  onClick={handlePartialForwardToDispatch}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs rounded-lg transition shadow-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Truck className="w-4 h-4" />
                  <span>Forward Partial (Dispatch Ready)</span>
                </button>
              </div>
              <p className="text-[11px] text-slate-500 m-0">
                💡 <b>Note:</b> When you do Forward Partial, the boxes you entered will immediately be available in <b>Dispatch</b> and the machine will remain <b>RUNNING</b>. The machine will not stop until you press <b>"Complete Job"</b>.
              </p>
            </div>

            {/* Workstation Action Buttons Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 pt-1">
              <button
                type="button"
                onClick={handleOpenAddMoreCratesModal}
                className="py-2.5 px-3 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl transition flex items-center justify-center gap-1.5 cursor-pointer shadow-xs"
                title="Add 2 or more crates to this running order from QC stock"
              >
                <PlusCircle className="w-4 h-4" />
                <span>+ Add Crates</span>
              </button>

              <button
                type="button"
                onClick={() => setIsShiftHandoverModalOpen(true)}
                className="py-2.5 px-3 bg-blue-700 hover:bg-blue-800 text-white font-extrabold text-xs rounded-xl transition flex items-center justify-center gap-1.5 cursor-pointer shadow-xs"
                title="Handover packing workstation to incoming shift operator without stopping the order"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Shift Handover</span>
              </button>

              {activeJob.status === 'Running' ? (
                <button
                  type="button"
                  onClick={() => onOpenHoldModal(selectedMachine)}
                  className="py-2.5 px-3 bg-orange-500 hover:bg-orange-600 text-white font-bold text-xs rounded-xl transition flex items-center justify-center gap-1.5 cursor-pointer shadow-xs"
                >
                  <Pause className="w-4 h-4" />
                  <span>Call In-Charge / Report Hold</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleResumePacking}
                  className="py-2.5 px-3 bg-[#319795] hover:bg-[#285e61] text-white font-bold text-xs rounded-xl transition flex items-center justify-center gap-1.5 cursor-pointer shadow-xs"
                >
                  <Play className="w-4 h-4" />
                  <span>Resume Run</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setIsReturnModalOpen(true)}
                className="py-2.5 px-3 bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs rounded-xl transition flex items-center justify-center gap-1.5 cursor-pointer shadow-xs"
              >
                <Undo2 className="w-4 h-4" />
                <span>Return Crates</span>
              </button>

              <button
                type="button"
                onClick={handleFinishPacking}
                className="py-2.5 px-3 bg-[#2f855a] hover:bg-[#276749] text-white font-bold text-xs rounded-xl transition flex items-center justify-center gap-1.5 cursor-pointer shadow-xs"
              >
                <Square className="w-4 h-4" />
                <span>Complete Job</span>
              </button>

              <button
                type="button"
                onClick={() => setIsCancelRevertModalOpen(true)}
                className="py-2.5 px-3 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-xl transition flex items-center justify-center gap-1.5 cursor-pointer shadow-xs"
              >
                <Trash2 className="w-4 h-4" />
                <span>Delete & Revert</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="p-6 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-500 text-center space-y-1">
            <div className="w-8 h-8 rounded-full bg-slate-200 text-slate-500 flex items-center justify-center mx-auto">
              <Package className="w-4 h-4" />
            </div>
            <div className="font-bold text-slate-700">Workstation [{selectedMachine}] is currently IDLE</div>
            <div>Select a Customer Order below to issue QC crates and start packing.</div>
          </div>
        )}
      </div>

      {/* ======================================================== */}
      {/* START NEW PACKING RUN FORM (WHEN STATION IDLE OR SWITCHED) */}
      {/* ======================================================== */}
      <div className="border-t border-slate-200 pt-5">
        <h4 className="text-xs font-extrabold text-slate-800 uppercase tracking-wide mb-3 flex items-center gap-1.5">
          <Play className="w-4 h-4 text-blue-600" />
          Start New Packing Run on [{selectedMachine}]:
        </h4>

        <form onSubmit={handleStartPacking} className="space-y-4">
          {/* Row 1: Operator & Shift */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-purple-700 uppercase mb-1">
                Packer Name / Team Leader <span className="text-rose-600">*Mandatory</span>:
              </label>
              <input
                type="text"
                list="packWorkerList"
                value={packerName}
                onChange={(e) => setPackerName(e.target.value)}
                placeholder="Type Packer Name..."
                className="w-full px-3 py-2 bg-white border border-purple-300 rounded-lg text-xs font-bold uppercase text-slate-800 outline-none"
                required
              />
              <datalist id="packWorkerList">
                {packWorkers.map((w, idx) => (
                  <option key={`${w}-${idx}`} value={w} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Working Shift:</label>
              <select
                value={shift}
                onChange={(e) => setShift(e.target.value as any)}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800 outline-none"
              >
                <option value="DAY">DAY SHIFT</option>
                <option value="NIGHT">NIGHT SHIFT</option>
              </select>
            </div>
          </div>

          {/* Row 1b: Helper / Crew Selection */}
          <div className="bg-purple-50/50 p-3.5 border border-purple-200 rounded-xl space-y-2">
            <span className="block text-xs font-bold text-purple-900 uppercase">
              Add Helpers to Workstation Crew:
            </span>
            <div className="flex flex-wrap gap-2 text-xs">
              {Array.from(
                new Set(
                  (state.floorWorkers || [])
                    .map(w => w.name)
                    .filter(name => name !== packerName)
                )
              ).map((workerName, idx) => {
                  const isChecked = selectedHelpers.includes(workerName);
                  return (
                    <label
                      key={`${workerName}-${idx}`}
                      className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border font-semibold cursor-pointer transition select-none ${
                        isChecked
                          ? 'bg-purple-200 border-purple-400 text-purple-900'
                          : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => {
                          setSelectedHelpers((prev) =>
                            isChecked
                              ? prev.filter((h) => h !== workerName)
                              : [...prev, workerName]
                          );
                        }}
                        className="rounded text-purple-600 focus:ring-purple-500 w-3.5 h-3.5"
                      />
                      <span>{workerName}</span>
                    </label>
                  );
                })}
            </div>
            {selectedHelpers.length > 0 && (
              <p className="text-[10px] text-purple-800 font-bold m-0 mt-1">
                Selected Crew: Lead {packerName} + {selectedHelpers.length} Helpers ({selectedHelpers.join(', ')})
              </p>
            )}
          </div>

          {/* Row 2: Customer Filter & Order Selection */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-blue-700 uppercase mb-1">
                Filter Orders by Customer:
              </label>
              <select
                value={filterCust}
                onChange={(e) => {
                  setFilterCust(e.target.value);
                  setSelectedOrderId('');
                  setSelectedCratesToIssue({});
                }}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800 outline-none"
              >
                <option value="">-- ALL CUSTOMERS --</option>
                {Array.from(new Set(packJobs.map((p) => p.customer))).map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                Select Customer Packing Order:
              </label>
              <select
                value={selectedOrderId}
                onChange={(e) => handleSelectOrder(e.target.value)}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800 outline-none"
              >
                <option value="">-- SELECT CUSTOMER ORDER --</option>
                {pendingOrders.map((pj) => (
                  <option key={pj.id} value={pj.id}>
                    {pj.id} — {pj.customer} [{pj.kitType}] (Target: {pj.orderQty.toLocaleString()} Pcs | Done:{' '}
                    {pj.packedBoxes || 0} Boxes)
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Order Details & QC Crate Selection Section */}
          {selectedOrder && (
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3 text-xs">
              <div className="flex items-center justify-between border-b border-slate-200 pb-2 flex-wrap gap-2">
                <span className="font-extrabold text-slate-900 uppercase text-sm flex items-center gap-1.5">
                  <Box className="w-4 h-4 text-emerald-600" />
                  {selectedOrder.customer} — {selectedOrder.kitType}
                </span>
                <button
                  type="button"
                  onClick={() => onOpenOrderSpecModal(selectedOrder.id)}
                  className="flex items-center gap-1 text-[11px] font-bold text-blue-700 hover:text-blue-900 bg-blue-100 hover:bg-blue-200 px-2.5 py-1 rounded-lg transition cursor-pointer"
                >
                  <Info className="w-3.5 h-3.5" /> Full Spec Sheet
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-slate-700 bg-white p-3 rounded-lg border border-slate-200">
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">Order Qty:</span>
                  <b>{selectedOrder.orderQty.toLocaleString()} Pcs</b> ({selectedOrder.pcsPerBox} Pcs/Box)
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">Target Dispatch:</span>
                  <b className="text-rose-700">{selectedOrder.dispatchDate}</b>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">Specs:</span>
                  Wrap: <b>{selectedOrder.wrapping || 'Standard'}</b> | Label: <b>{selectedOrder.labeling || 'Standard'}</b>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">Packed So Far:</span>
                  <b className="text-emerald-700">{selectedOrder.packedBoxes || 0} Boxes</b> (
                  {((selectedOrder.packedBoxes || 0) * selectedOrder.pcsPerBox).toLocaleString()} Pcs)
                </div>
              </div>

              {/* DETAILED QC CRATE SELECTION BREAKDOWN PER COMPONENT */}
              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between">
                  <span className="font-extrabold text-slate-900 flex items-center gap-1.5">
                    <Layers className="w-4 h-4 text-amber-600" />
                    Select QC Approved Crates to Issue to Machine:
                  </span>
                  <span className="text-[11px] font-bold text-emerald-800 bg-emerald-100 px-2.5 py-0.5 rounded-full">
                    Total Selected: {totalCratesSelected} Crates
                  </span>
                </div>

                <div className="space-y-2.5">
                  {getRequiredItemsList(selectedOrder).map((item) => {
                    if (item === 'Tissue') {
                      return (
                        <div
                          key="Tissue"
                          className="p-2.5 bg-blue-50/60 border border-blue-200 rounded-lg flex items-center justify-between"
                        >
                          <div className="flex items-center gap-2">
                            <span className="w-2.5 h-2.5 rounded-full bg-blue-500"></span>
                            <span className="font-bold text-blue-900">Tissue / Napkin Roll:</span>
                            <span className="text-slate-600">Raw Material In-Stock (Direct Feed)</span>
                          </div>
                          <span className="text-[10px] font-bold text-blue-700 bg-blue-100 px-2 py-0.5 rounded">
                            Continuous Feed
                          </span>
                        </div>
                      );
                    }

                    const qcJobs = getQcJobsForProduct(item);
                    const totalAvailForItem = qcJobs.reduce((sum, j) => sum + (j.availableQcCrates || 0), 0);

                    return (
                      <div
                        key={item}
                        className={`p-3 rounded-xl border ${
                          totalAvailForItem > 0
                            ? 'bg-white border-slate-200 shadow-2xs'
                            : 'bg-rose-50/60 border-rose-200'
                        }`}
                      >
                        <div className="flex items-center justify-between mb-2">
                          <div className="flex items-center gap-2">
                            <span className="font-extrabold text-slate-900 uppercase">{item}</span>
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                totalAvailForItem > 0
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-rose-100 text-rose-800'
                              }`}
                            >
                              {totalAvailForItem > 0 ? `${totalAvailForItem} Crates in QC Stock` : '0 QC Stock Available'}
                            </span>
                          </div>
                        </div>

                        {qcJobs.length === 0 ? (
                          <div className="text-[11px] text-rose-700 font-semibold bg-rose-50 p-2 rounded-lg border border-rose-200">
                            ⚠️ No QC Approved Crates available for {item}. Please process and pass crates in QC Desk first.
                          </div>
                        ) : (
                          <div className="space-y-2">
                            {qcJobs.map((j) => {
                              const currentSelected = selectedCratesToIssue[j.id] || 0;
                              const maxAvail = j.availableQcCrates || 0;
                              
                              const completedQcBatches = (j.runningBatches || []).filter(b => b.stage === 'QC' && b.status === 'Completed');
                              const completedQcPieces = completedQcBatches.reduce((sum, b) => sum + (b.producedPieces || 0), 0);
                              const completedQcCrates = completedQcBatches.reduce((sum, b) => sum + (b.producedQty || 0), 0);
                              
                              const crateCap = completedQcPieces > 0 && completedQcCrates > 0
                                ? Math.round(completedQcPieces / completedQcCrates)
                                : (j.pcsPerCrateForming || state.crateCapacityMaster?.[j.product]?.formingPcs || 7000);

                              // Find completed/running QC batches for batch-level traceability
                              const qcBatches = (j.runningBatches || []).filter(
                                (b) => b.stage === 'QC' || b.machine === 'QC-Desk'
                              );

                              return (
                                <div
                                  key={j.id}
                                  className={`p-3 rounded-xl border transition space-y-2 ${
                                    currentSelected > 0
                                      ? 'bg-amber-50/60 border-amber-300 shadow-2xs'
                                      : 'bg-slate-50 border-slate-200'
                                  }`}
                                >
                                  <div className="flex items-center justify-between flex-wrap gap-2">
                                    <div>
                                      <div className="flex items-center gap-2">
                                        <span className="font-extrabold text-blue-900 text-xs">{j.id}</span>
                                        <span className="text-[10px] font-bold bg-slate-200/80 px-2 py-0.5 rounded text-slate-700">
                                          Brand: {j.paperBrand || 'ITC'}
                                        </span>
                                        <span className="text-[10px] font-extrabold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded">
                                          {maxAvail} QC Crates ({ (maxAvail * crateCap).toLocaleString() } Pcs)
                                        </span>
                                      </div>
                                      {qcBatches.length > 0 && (
                                        <div className="text-[10px] text-slate-500 font-semibold mt-1 flex flex-wrap gap-2">
                                          {qcBatches.slice(0, 2).map((qb) => (
                                            <span key={qb.batchId} className="bg-white border border-slate-200 px-1.5 py-0.5 rounded text-slate-600">
                                              🔍 Lot #{qb.batchId} | Inspector: <b>{qb.worker}</b> {qb.sourceOperator ? `(Formed by ${qb.sourceOperator})` : ''}
                                            </span>
                                          ))}
                                        </div>
                                      )}
                                    </div>

                                    <div className="flex items-center gap-2">
                                      <span className="text-[11px] font-extrabold text-slate-700">Issue Crates:</span>
                                      <div className="flex items-center gap-1 bg-white border border-slate-300 rounded-lg p-0.5 shadow-2xs">
                                        <button
                                          type="button"
                                          onClick={() => handleSetCrateQuantity(j.id, currentSelected - 1, maxAvail)}
                                          disabled={currentSelected <= 0}
                                          className="p-1 hover:bg-slate-100 rounded disabled:opacity-30 cursor-pointer"
                                        >
                                          <Minus className="w-3.5 h-3.5 text-slate-700" />
                                        </button>
                                        <input
                                          type="number"
                                          min={0}
                                          max={maxAvail}
                                          value={currentSelected}
                                          onChange={(e) =>
                                            handleSetCrateQuantity(j.id, parseInt(e.target.value, 10) || 0, maxAvail)
                                          }
                                          className="w-12 text-center font-black text-xs text-blue-950 bg-transparent outline-none"
                                        />
                                        <button
                                          type="button"
                                          onClick={() => handleSetCrateQuantity(j.id, currentSelected + 1, maxAvail)}
                                          disabled={currentSelected >= maxAvail}
                                          className="p-1 hover:bg-slate-100 rounded disabled:opacity-30 cursor-pointer"
                                        >
                                          <Plus className="w-3.5 h-3.5 text-slate-700" />
                                        </button>
                                      </div>

                                      <button
                                        type="button"
                                        onClick={() => handleSetCrateQuantity(j.id, maxAvail, maxAvail)}
                                        className="text-[10px] font-black text-blue-700 hover:text-blue-900 bg-blue-100 hover:bg-blue-200 px-2 py-1.5 rounded-lg cursor-pointer border border-blue-300 transition"
                                      >
                                        Select All ({maxAvail})
                                      </button>
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={!selectedOrderId}
            className="w-full py-3 bg-[#2b6cb0] hover:bg-[#1a365d] disabled:opacity-50 text-white font-extrabold text-xs rounded-xl transition shadow-xs flex items-center justify-center gap-2 cursor-pointer"
          >
            <Play className="w-4 h-4 fill-white" />
            <span>Start Packing Run on {selectedMachine} ({totalCratesSelected} Crates Selected)</span>
          </button>
        </form>
      </div>

      {/* ======================================================== */}
      {/* MODAL: UN-ISSUE / RETURN CRATES BACK TO QC INVENTORY */}
      {/* ======================================================== */}
      {isReturnModalOpen && activeJob && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2 text-amber-800">
                <Undo2 className="w-5 h-5 text-amber-600" />
                <h3 className="text-sm font-bold m-0">Return Leftover Crates to QC Stock</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsReturnModalOpen(false)}
                className="text-slate-400 hover:text-rose-600 text-sm font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <p className="text-xs text-slate-600 m-0">
              If you had issued excess crates and crates are left over after the work is complete, return them directly to QC stock from here:
            </p>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-700 font-bold mb-1">
                  1. Select Job Lot to Return From:
                </label>
                <select
                  value={returnJobId}
                  onChange={(e) => {
                    setReturnJobId(e.target.value);
                    setReturnCratesQty(1);
                  }}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg font-bold text-slate-800 outline-none"
                >
                  <option value="">-- SELECT ISSUED JOB LOT --</option>
                  {Object.entries(activeJob.issuedCrates || {}).map(([jId, crates]) => {
                    const jobObj = state.jobs.find((j) => j.id === jId);
                    return (
                      <option key={jId} value={jId}>
                        {jId} ({jobObj?.product || 'Item'}) — Currently Issued: {crates} Crates
                      </option>
                    );
                  })}
                </select>
              </div>

              {returnJobId && (
                <div>
                  <label className="block text-slate-700 font-bold mb-1">
                    2. Quantity of Crates to Return:
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={1}
                      max={activeJob.issuedCrates?.[returnJobId] || 1}
                      value={returnCratesQty}
                      onChange={(e) => setReturnCratesQty(parseInt(e.target.value, 10) || 1)}
                      className="w-24 px-3 py-2 bg-white border border-amber-300 rounded-lg font-extrabold text-slate-800 outline-none"
                    />
                    <span className="text-slate-500 font-medium">
                      Max Returnable: <b>{activeJob.issuedCrates?.[returnJobId] || 0} Crates</b>
                    </span>
                  </div>
                </div>
              )}
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsReturnModalOpen(false)}
                className="flex-1 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleReturnCratesToQc}
                disabled={!returnJobId}
                className="flex-1 py-2 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-bold text-xs rounded-xl cursor-pointer"
              >
                Confirm Return to QC
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: DELETE & REVERT RUN (RESTORE ALL RAW MATERIAL TO QC INVENTORY) */}
      {/* ========================================================================= */}
      {isCancelRevertModalOpen && activeJob && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2 text-rose-700">
                <Trash2 className="w-5 h-5 text-rose-600" />
                <h3 className="text-sm font-bold m-0">Delete & Revert Active Packing Run</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsCancelRevertModalOpen(false)}
                className="text-slate-400 hover:text-rose-600 text-sm font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <p className="text-xs text-slate-700 leading-relaxed m-0">
              Do you want to cancel and delete the run of order <b>[{activeJob.id} — {activeJob.customer}]</b> currently running on <b>[{selectedMachine}]</b>?
            </p>

            {/* Issued Crates Return List Breakdown */}
            <div className="bg-rose-50 border border-rose-200 rounded-xl p-3 space-y-2 text-xs">
              <div className="font-extrabold text-rose-900 flex items-center gap-1.5">
                <Undo2 className="w-4 h-4 text-rose-700" />
                Material to be returned to QC Inventory:
              </div>
              {activeJob.issuedCrates && Object.keys(activeJob.issuedCrates).length > 0 ? (
                <div className="space-y-1">
                  {Object.entries(activeJob.issuedCrates).map(([jId, crates]) => {
                    const jobObj = state.jobs.find((j) => j.id === jId);
                    return (
                      <div
                        key={jId}
                        className="bg-white p-2 rounded-lg border border-rose-200 flex items-center justify-between text-slate-800"
                      >
                        <div>
                          <b className="text-blue-900">{jId}</b> ({jobObj?.product || 'Item'})
                        </div>
                        <span className="font-extrabold text-rose-700 bg-rose-100 px-2 py-0.5 rounded">
                          +{crates} Crates back to QC
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="text-slate-600 italic">No specific crate deductions to restore.</div>
              )}
            </div>

            <div className="text-[11px] text-slate-500">
              ⚡ Upon confirmation, this running entry will be removed, the machine will become <b>IDLE</b>, and all material will be safely returned to QC stock.
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsCancelRevertModalOpen(false)}
                className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl cursor-pointer"
              >
                No, Keep Running
              </button>
              <button
                type="button"
                onClick={handleConfirmCancelAndRevert}
                className="flex-1 py-2.5 bg-rose-600 hover:bg-rose-700 text-white font-extrabold text-xs rounded-xl cursor-pointer shadow-xs"
              >
                Yes, Delete & Return Material
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* MODAL: HOLD STATION WITH MAINTENANCE BREAKDOWN ALERT */}
      {/* ======================================================== */}
      {isHoldModalOpen && activeJob && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2 text-orange-700">
                <Pause className="w-5 h-5" />
                <h3 className="text-sm font-bold m-0">Hold Workstation & Maintenance Alert</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsHoldModalOpen(false)}
                className="text-slate-400 hover:text-rose-600 text-sm font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <p className="text-xs text-slate-600 m-0">
              If there is any technical or material issue in the machine, enter the hold reason so the maintenance team gets alerted immediately:
            </p>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-700 font-bold mb-1">Select Breakdown Reason:</label>
                <select
                  value={holdReasonSelection}
                  onChange={(e) => setHoldReasonSelection(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg font-bold text-slate-800 outline-none"
                >
                  <option value="Mechanical Sealer / Tooling Fault">Mechanical Sealer / Tooling Fault</option>
                  <option value="Wrapper Film / Paper Roll Jam">Wrapper Film / Paper Roll Jam</option>
                  <option value="Heater Temperature Fluctuation">Heater Temperature Fluctuation</option>
                  <option value="Raw Material / Crate Quality Issue">Raw Material / Crate Quality Issue</option>
                  <option value="Electrical / Sensor Fault">Electrical / Sensor Fault</option>
                  <option value="Shift Handover / Operator Break">Shift Handover / Operator Break</option>
                  <option value="Other Maintenance Check">Other Maintenance Check</option>
                </select>
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">Additional Operator Remarks:</label>
                <textarea
                  rows={2}
                  value={holdRemarks}
                  onChange={(e) => setHoldRemarks(e.target.value)}
                  placeholder="Specific details for maintenance team..."
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-800 outline-none"
                />
              </div>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsHoldModalOpen(false)}
                className="flex-1 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmHoldStation}
                className="flex-1 py-2 bg-orange-600 hover:bg-orange-700 text-white font-bold text-xs rounded-xl cursor-pointer"
              >
                Confirm Hold & Alert
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* MODAL: ADD MORE CRATES TO RUNNING ORDER */}
      {/* ======================================================== */}
      {isAddMoreCratesModalOpen && activeJob && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2 text-blue-700">
                <PlusCircle className="w-5 h-5 text-blue-600" />
                <div>
                  <h3 className="text-sm font-extrabold m-0">Add More Crates to Running Order</h3>
                  <p className="text-[11px] text-slate-500 m-0">
                    Issue additional QC crates to the same running order
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsAddMoreCratesModalOpen(false)}
                className="text-slate-400 hover:text-rose-600 text-sm font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="bg-blue-50 border border-blue-200 rounded-xl p-3 text-xs space-y-1 text-blue-950">
              <div className="flex justify-between">
                <span>Active Workstation:</span>
                <b>{selectedMachine}</b>
              </div>
              <div className="flex justify-between">
                <span>Order ID & Customer:</span>
                <b>{activeJob.id} — {activeJob.customer}</b>
              </div>
              <div className="flex justify-between">
                <span>Kit Type:</span>
                <b className="text-blue-900">{activeJob.kitType}</b>
              </div>
            </div>

            {/* Quick action to add 2-2 crates to all */}
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-slate-700 uppercase">
                Select Crates from QC Stock:
              </label>
              <button
                type="button"
                onClick={() => {
                  const items = activeJob.kitItems || [activeJob.kitType];
                  const newSel: Record<string, number> = {};
                  items.forEach((item) => {
                    const candidate = state.jobs.find(
                      (j) => j.product === item && (j.availableQcCrates || 0) > 0
                    );
                    if (candidate) {
                      newSel[candidate.id] = Math.min(2, candidate.availableQcCrates || 0);
                    }
                  });
                  setAddMoreCratesSelection(newSel);
                }}
                className="text-[11px] font-bold text-blue-700 bg-blue-100 hover:bg-blue-200 px-2 py-0.5 rounded cursor-pointer transition"
              >
                ⚡ Set +2 Crates to All
              </button>
            </div>

            {/* Item-wise crate selectors */}
            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {(activeJob.kitItems && activeJob.kitItems.length > 0
                ? activeJob.kitItems
                : [activeJob.kitType]
              ).map((item) => {
                const candidateJobs = state.jobs.filter(
                  (j) => j.product === item && (j.availableQcCrates || 0) > 0
                );
                const bestJob = candidateJobs[0];
                const currentCount = bestJob ? addMoreCratesSelection[bestJob.id] || 0 : 0;
                const inMachineCurrently = bestJob && activeJob.issuedCrates ? activeJob.issuedCrates[bestJob.id] || 0 : 0;

                return (
                  <div
                    key={item}
                    className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="space-y-0.5">
                      <div className="font-extrabold text-slate-800">{item}</div>
                      {bestJob ? (
                        <div className="text-[11px] text-slate-500">
                          Job: <b className="text-blue-900">{bestJob.id}</b> | QC Stock Available:{' '}
                          <b className="text-emerald-700">{bestJob.availableQcCrates} Crates</b>
                          {inMachineCurrently > 0 && (
                            <span className="text-amber-800 ml-1">
                              (Machine has {inMachineCurrently} Crates)
                            </span>
                          )}
                        </div>
                      ) : (
                        <div className="text-[11px] text-rose-600 font-bold">
                          ⚠️ No QC Stock Available for {item}!
                        </div>
                      )}
                    </div>

                    {bestJob && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setAddMoreCratesSelection((prev) => ({
                              ...prev,
                              [bestJob.id]: Math.max(0, (prev[bestJob.id] || 0) - 1)
                            }));
                          }}
                          className="w-7 h-7 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg font-bold text-slate-700 flex items-center justify-center cursor-pointer"
                        >
                          -
                        </button>
                        <input
                          type="number"
                          min={0}
                          max={bestJob.availableQcCrates || 999}
                          value={currentCount}
                          onChange={(e) => {
                            const val = Math.max(0, parseInt(e.target.value, 10) || 0);
                            setAddMoreCratesSelection((prev) => ({
                              ...prev,
                              [bestJob.id]: Math.min(val, bestJob.availableQcCrates || 0)
                            }));
                          }}
                          className="w-14 px-2 py-1 text-center bg-white border border-blue-300 rounded-lg font-extrabold text-slate-900 text-xs outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            setAddMoreCratesSelection((prev) => ({
                              ...prev,
                              [bestJob.id]: Math.min(
                                (prev[bestJob.id] || 0) + 1,
                                bestJob.availableQcCrates || 0
                              )
                            }));
                          }}
                          className="w-7 h-7 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg font-bold text-slate-700 flex items-center justify-center cursor-pointer"
                        >
                          +
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setAddMoreCratesSelection((prev) => ({
                              ...prev,
                              [bestJob.id]: Math.min(2, bestJob.availableQcCrates || 0)
                            }));
                          }}
                          className="px-2 py-1 bg-blue-100 hover:bg-blue-200 text-blue-800 font-bold text-[11px] rounded-lg cursor-pointer"
                        >
                          +2
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Total additional crates count */}
            <div className="bg-slate-100 p-2.5 rounded-xl flex items-center justify-between text-xs font-bold">
              <span className="text-slate-600">Total Crates to Add:</span>
              <span className="text-blue-900 font-black text-sm">
                +{Object.values(addMoreCratesSelection).reduce((sum, c) => sum + (c || 0), 0)} Crates
              </span>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsAddMoreCratesModalOpen(false)}
                className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmAddMoreCrates}
                className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-xs rounded-xl cursor-pointer shadow-xs flex items-center justify-center gap-1.5"
              >
                <Check className="w-4 h-4" />
                <span>Confirm & Add Crates</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SHIFT HANDOVER MODAL */}
      {activeJob && (
        <ShiftHandoverModal
          isOpen={isShiftHandoverModalOpen}
          onClose={() => setIsShiftHandoverModalOpen(false)}
          batch={{
            batchId: activeJob.id,
            stage: 'Packing',
            machine: selectedMachine,
            shift: activeJob.shift || shift,
            startTime: activeJob.startTime || '',
            status: activeJob.status === 'Held' ? 'Held' : 'Running',
            worker: activeJob.worker || packerName,
            user: activeJob.worker || packerName,
            producedQty: 0,
            meterReading: 0,
            slices: activeJob.slices || []
          }}
          job={{
            id: activeJob.id,
            product: (activeJob.kitType as any) || '80 ML',
            stage: 'Packing',
            availableRolls: 0,
            availableCuttingCrates: 0,
            availableFormingCrates: 0,
            availableQcCrates: 0
          }}
          machine={selectedMachine}
          stageName="Packing"
          availableWorkers={(state.floorWorkers || []).map(w => w.name)}
          unitLabel="Boxes"
          initialProducedQty={parseFloat(packedBoxesInput) || undefined}
          onConfirmHandover={handleConfirmShiftHandover}
        />
      )}

      {/* ======================================================== */}
      {/* 📊 COMPLETED PACKING ORDERS / EDIT & SHIFT RUN HISTORY */}
      {/* ======================================================== */}
      <div className="border-t border-slate-200 pt-6 mt-6 space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl border border-slate-200">
            <button
              type="button"
              onClick={() => setBottomTab('COMPLETED')}
              className={`px-3 py-1.5 rounded-lg text-xs font-black transition cursor-pointer ${
                bottomTab === 'COMPLETED'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-white'
              }`}
            >
              ✅ Completed / Packed Orders & Edit ({completedPackOrders.length})
            </button>
            <button
              type="button"
              onClick={() => setBottomTab('RUNS')}
              className={`px-3 py-1.5 rounded-lg text-xs font-black transition cursor-pointer ${
                bottomTab === 'RUNS'
                  ? 'bg-slate-800 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-white'
              }`}
            >
              📊 Packing Shift Sessions ({allHistoryRuns.length})
            </button>
          </div>
          <span className="text-xs bg-emerald-100 text-emerald-800 font-extrabold px-2.5 py-1 rounded-full">
            {bottomTab === 'COMPLETED'
              ? `Total Orders Tracked: ${completedPackOrders.length}`
              : `Total Packing Sessions: ${allHistoryRuns.length}`}
          </span>
        </div>

        {bottomTab === 'COMPLETED' ? (
          completedPackOrders.length === 0 ? (
            <div className="p-8 text-center bg-slate-50 border border-dashed border-slate-200 rounded-xl text-slate-500 text-xs font-semibold">
              No packed or finished orders yet. Once packing starts or completes, orders appear here for review and editing.
            </div>
          ) : (
            <div className="overflow-x-auto border border-slate-200 rounded-xl shadow-2xs">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-900 text-white font-extrabold uppercase text-[10px] tracking-wider">
                    <th className="px-4 py-3">Order ID</th>
                    <th className="px-4 py-3">Customer</th>
                    <th className="px-4 py-3">Kit / Product</th>
                    <th className="px-4 py-3 text-right">Target Qty</th>
                    <th className="px-4 py-3 text-right">Packed Boxes</th>
                    <th className="px-4 py-3 text-right">Dispatched</th>
                    <th className="px-4 py-3 text-center">Status</th>
                    <th className="px-4 py-3 text-center">Edit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 bg-white">
                  {completedPackOrders.map((pj) => {
                    const targetBoxes = Math.ceil((pj.orderQty || 0) / (pj.pcsPerBox || 1));
                    return (
                      <tr key={pj.id} className="hover:bg-slate-50/80 transition-colors font-medium text-slate-800">
                        <td className="px-4 py-3 font-mono font-bold text-blue-800">{pj.id}</td>
                        <td className="px-4 py-3 font-bold text-slate-900">{pj.customer}</td>
                        <td className="px-4 py-3">
                          <div className="font-bold text-slate-800">{pj.kitType}</div>
                          <div className="text-[10px] text-slate-500">{pj.pcsPerBox} pcs/box</div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono">
                          <div className="font-bold text-slate-800">{targetBoxes.toLocaleString()} Boxes</div>
                          <div className="text-[10px] text-slate-500">{(pj.orderQty || 0).toLocaleString()} Pcs</div>
                        </td>
                        <td className="px-4 py-3 text-right font-extrabold text-emerald-700">
                          {(pj.packedBoxes || 0).toLocaleString()} Boxes
                        </td>
                        <td className="px-4 py-3 text-right font-bold text-indigo-700">
                          {(pj.dispatchedBoxes || 0).toLocaleString()} Boxes
                        </td>
                        <td className="px-4 py-3 text-center">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${
                            pj.status === '100% Dispatched & Closed'
                              ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                              : pj.status === 'Finished Packing'
                                ? 'bg-blue-100 text-blue-800 border-blue-300'
                                : 'bg-amber-100 text-amber-800 border-amber-300'
                          }`}>
                            {pj.status}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-center">
                          <button
                            type="button"
                            onClick={() => handleOpenEditPackOrder(pj)}
                            className="px-2.5 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 rounded-lg font-bold text-[11px] transition inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                            <span>Edit</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        ) : allHistoryRuns.length === 0 ? (
          <div className="p-8 text-center bg-slate-50 border border-dashed border-slate-200 rounded-xl text-slate-500 text-xs font-semibold">
            No packing run sessions completed yet. Start and complete runs to see live performance audits.
          </div>
        ) : (
          <div className="overflow-x-auto border border-slate-200 rounded-xl shadow-2xs">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-900 text-white font-extrabold uppercase text-[10px] tracking-wider">
                  <th className="px-4 py-3">Date & Shift</th>
                  <th className="px-4 py-3">Workstation</th>
                  <th className="px-4 py-3">Lead Packer (Operator)</th>
                  <th className="px-4 py-3">Helpers / Crew</th>
                  <th className="px-4 py-3">Customer Order</th>
                  <th className="px-4 py-3 text-right">Output Packed</th>
                  <th className="px-4 py-3 text-center">Run Duration</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {allHistoryRuns.map((run, idx) => (
                  <tr key={idx} className="hover:bg-slate-50/80 transition-colors font-medium text-slate-800">
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="font-extrabold text-slate-900">{run.date}</div>
                      <span className={`inline-block text-[9px] font-black px-1.5 py-0.2 rounded mt-0.5 uppercase ${
                        run.shift === 'NIGHT'
                          ? 'bg-purple-100 text-purple-800 border border-purple-200'
                          : 'bg-amber-100 text-amber-900 border border-amber-200'
                      }`}>
                        {run.shift} SHIFT
                      </span>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap font-bold text-blue-900">
                      {run.machine}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span className="font-black text-slate-900">{run.worker}</span>
                    </td>
                    <td className="px-4 py-3">
                      {run.helpers && run.helpers.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {run.helpers.map((h, hIdx) => (
                            <span key={`${h}-${hIdx}`} className="bg-slate-100 border border-slate-200 px-1.5 py-0.5 rounded text-[10px] font-bold text-slate-700">
                              👤 {h}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-slate-400 italic text-[11px]">No helpers</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-bold text-slate-900 truncate max-w-[150px]">{run.customer}</div>
                      <span className="text-slate-500 font-semibold text-[10px]">{run.kitType} ({run.pcsPerBox} pcs/box)</span>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="font-black text-emerald-700 text-sm">
                        {run.boxesPacked.toLocaleString()} <span className="text-[11px] font-bold text-slate-500">Boxes</span>
                      </div>
                      <span className="text-[10px] text-slate-400 font-bold block">
                        = { (run.boxesPacked * run.pcsPerBox).toLocaleString() } Pcs
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center whitespace-nowrap">
                      <div className="bg-slate-100 px-2 py-1 rounded text-[10px] font-extrabold text-slate-700 inline-block font-mono border border-slate-200">
                        ⏱️ {run.startTime || '-'} to {run.endTime || '-'}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Edit Completed Packing Order Modal */}
      {editingPackOrder && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEditedPackOrder}
            className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl border border-slate-200 animate-in fade-in duration-150"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <Pencil className="w-5 h-5 text-amber-600" />
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900 m-0">Edit Packing Order</h3>
                  <p className="text-[11px] text-slate-500 m-0">
                    {editingPackOrder.id} — {editingPackOrder.customer} ({editingPackOrder.kitType})
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingPackOrder(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Total Packed Boxes</label>
                <input
                  type="number"
                  min={0}
                  value={editPackedBoxes}
                  onChange={(e) => setEditPackedBoxes(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg font-bold text-slate-900 outline-none focus:border-teal-500"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Order Status</label>
                <select
                  value={editPackStatus}
                  onChange={(e) => setEditPackStatus(e.target.value as PackJob['status'])}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg font-bold text-slate-900 outline-none focus:border-teal-500"
                >
                  <option value="Pending Queue">Pending Queue (Re-open to Active Queue)</option>
                  <option value="Partially Packed">Partially Packed (Active Queue)</option>
                  <option value="Finished Packing">Finished Packing (Ready for Dispatch)</option>
                  <option value="Partially Dispatched">Partially Dispatched</option>
                  <option value="100% Dispatched & Closed">100% Dispatched & Closed</option>
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setEditingPackOrder(null)}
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
