import React, { useState, useEffect } from 'react';
import { ArrowLeft, Cog, Play, Pause, Square, Zap, Undo2, XCircle, Check, X, Pencil, Layers, AlertCircle, Box, Wrench, Search, ShieldCheck, CheckCircle2, AlertTriangle, RotateCcw, Calendar, Clock, Filter, ArrowUp, ArrowDown, ArrowUpDown, FileSpreadsheet, ChevronUp, ChevronDown } from 'lucide-react';
import { FactoryState, Job, ProductType, RunningBatch, OperatorRunSlice, LogEntry, ShiftHandoverRecord } from '../../types';
import { PRODUCTS, DEPT_WORKERS, MACHINES, DEFAULT_PCS_PER_KG_MAP } from '../../lib/constants';
import { getCurrentExpectedShift, getJobAllReels, getJobAllGsms, getJobReelsSummary, getJobPlannedLayers, calculateCratePieces, calculateDeskBalance } from '../../lib/utils';
import { getJobStageShiftLedger } from '../../lib/shiftSlices';
import { getNumberingMaster, generateFormingBatchId } from '../../lib/numberingMaster';
import { MachineBreakdownBanner } from '../MachineBreakdownBanner';
import { LotGenealogyModal } from '../LotGenealogyModal';
import { ShiftHandoverModal } from '../ShiftHandoverModal';
import { StationCrewModal } from '../StationCrewModal';
import { Users } from 'lucide-react';

import { autoRegisterWorker, autoRegisterCrew } from '../../lib/workerUtils';
interface FormingViewProps {
  state: FactoryState;
  onBackToHub: () => void;
  onSaveState: (state: FactoryState) => void;
  onOpenHoldModal: (machineName: string) => void;
  onOpenAttendModal?: (machineName: string) => void;
  onNavigateToTraceability?: (query: string) => void;
  currentUser?: { username: string; perms: string[] } | null;
}

export const FormingView: React.FC<FormingViewProps> = ({
  state,
  onBackToHub,
  onSaveState,
  onOpenHoldModal,
  onOpenAttendModal,
  onNavigateToTraceability,
  currentUser
}) => {
  const { jobs, shiftConfig } = state;
  const formFloorWorkers = (state.floorWorkers || []).filter(w => w.department === 'Forming');
  const formOperators = Array.from(new Set(formFloorWorkers.filter(w => w.role === 'OPERATOR').map(w => w.name)));
  const formWorkers = formOperators.length > 0
    ? formOperators
    : Array.from(new Set(state.deptWorkers?.['Forming'] || DEPT_WORKERS['Forming'] || ['Operator']));

  const currentSupervisor = currentUser?.username || 'forming_supervisor';

  // Daily Production Log Sheet Manual Time/Date Overrides (For delayed supervisor entry)
  const [logSheetStartTime, setLogSheetStartTime] = useState('');
  const [logSheetStopTime, setLogSheetStopTime] = useState('');
  const [logSheetDate, setLogSheetDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [showManualTimeOverride, setShowManualTimeOverride] = useState(false);
  const [showManualStopTimeOverride, setShowManualStopTimeOverride] = useState(false);

  const [filterProduct, setFilterProduct] = useState<string>('');
  const [selectedMachine, setSelectedMachine] = useState('Forming-1');
  const [shift, setShift] = useState<'DAY' | 'NIGHT'>(() => getCurrentExpectedShift(shiftConfig));
  const [operatorName, setOperatorName] = useState(formWorkers[0] || 'Operator');
  const [selectedPendingJobId, setSelectedPendingJobId] = useState('');
  const [issueCratesQty, setIssueCratesQty] = useState('');
  const [outputCrates, setOutputCrates] = useState('');
  const [loosePiecesInput, setLoosePiecesInput] = useState('0');
  const [pcsPerCrateOverride, setPcsPerCrateOverride] = useState<string>('');
  const [scrapPcs, setScrapPcs] = useState('0');
  const [scrapKg, setScrapKg] = useState('0');
  const [selectedActiveBatchId, setSelectedActiveBatchId] = useState('');
  const [tableTab, setTableTab] = useState<'ACTIVE' | 'COMPLETED' | 'ALL'>('ACTIVE');
  const [tableSearch, setTableSearch] = useState('');
  const [sortColumn, setSortColumn] = useState<string>('id');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [showFilters, setShowFilters] = useState<boolean>(false);
  const [colFilters, setColFilters] = useState({
    id: '',
    date: '',
    reel: '',
    gsm: '',
    mill: '',
    product: '',
    remark: '',
    stock: '',
    status: '',
  });

  // Strict Quantity & Crate Audit Error Modal State
  const [auditMismatchError, setAuditMismatchError] = useState<{
    outputPcs: number;
    outputCrates: number;
    inputPcs: number;
    inputCrates: number;
    scrapPcs: number;
    details: string;
  } | null>(null);

  // Genealogy Modal Job State
  const [genealogyModalJob, setGenealogyModalJob] = useState<Job | null>(null);

  // Shift Handover Modal State
  const [isShiftHandoverModalOpen, setIsShiftHandoverModalOpen] = useState(false);
  const [assignedHelpers, setAssignedHelpers] = useState<string[]>([]);
  const [isCrewModalOpen, setIsCrewModalOpen] = useState(false);

  // Dialog states for Quick Actions (Replacing window.prompt)
  const [isForwardModalOpen, setIsForwardModalOpen] = useState(false);
  const [forwardQtyInput, setForwardQtyInput] = useState('');

  const [isUnissueModalOpen, setIsUnissueModalOpen] = useState(false);
  const [unissueQtyInput, setUnissueQtyInput] = useState('');
  const [unissueTargetLotId, setUnissueTargetLotId] = useState('');
  const [selectedCuttingBatchId, setSelectedCuttingBatchId] = useState('');

  const [isCancelConfirmOpen, setIsCancelConfirmOpen] = useState(false);

  const [toastBanner, setToastBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const showToast = (type: 'success' | 'error', text: string) => {
    setToastBanner({ type, text });
    setTimeout(() => {
      setToastBanner((prev) => (prev?.text === text ? null : prev));
    }, 6000);
  };

  // Edit Completed Forming Entry Modal State
  const [editingCompletedJob, setEditingCompletedJob] = useState<Job | null>(null);
  const [editAvailFormCrates, setEditAvailFormCrates] = useState('');
  const [editTotalFormedPieces, setEditTotalFormedPieces] = useState('');
  const [editFormScrapPcs, setEditFormScrapPcs] = useState('');
  const [editFormRemark, setEditFormRemark] = useState('');

  const handleOpenEditFormingJob = (job: Job) => {
    setEditingCompletedJob(job);
    setEditAvailFormCrates(String(job.availableFormingCrates ?? 0));
    setEditTotalFormedPieces(String(job.totalFormedPieces ?? 0));
    setEditFormScrapPcs(String(job.formingScrapPcs ?? job.formingRejectedPcs ?? 0));
    setEditFormRemark(job.customRemark || '');
  };

  const handleSaveEditedFormingJob = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCompletedJob) return;

    const newCrates = Math.max(0, parseFloat(editAvailFormCrates) || 0);
    const newFormedPcs = Math.max(0, parseInt(editTotalFormedPieces, 10) || 0);
    const newScrapPcs = Math.max(0, parseInt(editFormScrapPcs, 10) || 0);
    const newRemark = editFormRemark.trim();

    const updatedJobs = jobs.map((j) => {
      if (j.id !== editingCompletedJob.id) return j;
      return {
        ...j,
        availableFormingCrates: newCrates,
        isReadyForQcInspection: newCrates > 0 ? true : j.isReadyForQcInspection,
        totalFormedPieces: newFormedPcs,
        formingScrapPcs: newScrapPcs,
        formingRejectedPcs: newScrapPcs,
        customRemark: newRemark || j.customRemark
      };
    });

    const now = new Date();
    const auditLog: LogEntry = {
      jobId: editingCompletedJob.id,
      product: editingCompletedJob.product,
      stage: 'Forming',
      machine: 'FORM-EDIT',
      shift,
      action: `✏️ Completed Forming Entry Edited: Avail QC Crates=${newCrates}, Formed 3D Pcs=${newFormedPcs.toLocaleString()}, Scrap=${newScrapPcs} Pcs | By ${currentSupervisor}`,
      worker: currentSupervisor,
      user: currentSupervisor,
      rawDate: now.toISOString().split('T')[0],
      timestamp: now.toLocaleString()
    };

    onSaveState({
      ...state,
      jobs: updatedJobs,
      logs: [...(state.logs || []), auditLog]
    });

    setEditingCompletedJob(null);
    showToast('success', `✅ Forming Entry Updated for Job [${editingCompletedJob.id}]!`);
  };

  // Pending queue of cut crates ready for Forming
  let pendingCutJobs = jobs.filter((j) => {
    const cutCrates = Number(j.availableCuttingCrates) || 0;
    if (j.availableCuttingCrates !== undefined) {
      return cutCrates > 0;
    }
    if (j.stage === 'QC' || j.stage === 'Packing' || j.stage === 'Dispatched') {
      return false;
    }
    const cutBatches = (j.runningBatches || []).filter(
      (b) => b.stage === 'Cutting' || b.machine?.startsWith('Cutting')
    );
    const totalCutProduced = cutBatches.reduce((sum, b) => sum + (Number(b.producedQty) || 0), 0);
    const formBatches = (j.runningBatches || []).filter(
      (b) => b.stage === 'Forming' || b.machine?.startsWith('Forming')
    );
    const totalFormIssued = formBatches.reduce((sum, b) => sum + (Number(b.issuedQty) || 0), 0);
    const unformedCrates = Math.max(0, totalCutProduced - totalFormIssued);
    return unformedCrates > 0;
  });
  if (filterProduct) {
    pendingCutJobs = pendingCutJobs.filter((j) => j.product === filterProduct);
  }

  const selectedPendingJob = jobs.find((j) => j.id === selectedPendingJobId);

  // Active running / held batches on selected machine
  const activeBatches: Array<{ job: Job; batch: RunningBatch }> = [];
  jobs.forEach((j) => {
    if (j.runningBatches) {
      j.runningBatches.forEach((b) => {
        if (b.machine === selectedMachine && (b.status === 'Running' || b.status === 'Held')) {
          activeBatches.push({ job: j, batch: b });
        }
      });
    }
  });

  const activeBatchObj =
    activeBatches.find((item) => item.batch?.batchId === selectedActiveBatchId) || activeBatches[0];

  useEffect(() => {
    if (activeBatchObj?.job) {
      const savedVal = activeBatchObj.job.pcsPerCrateForming;
      if (savedVal) {
        setPcsPerCrateOverride(String(savedVal));
      } else {
        const masterVal = state.crateCapacityMaster?.[activeBatchObj.job.product]?.formingPcs;
        setPcsPerCrateOverride(masterVal ? String(masterVal) : '');
      }
    } else {
      setPcsPerCrateOverride('');
    }

    if (activeBatchObj?.batch) {
      if (activeBatchObj.batch.worker) {
        setOperatorName(activeBatchObj.batch.worker);
      }
      if (activeBatchObj.batch.helpers) {
        setAssignedHelpers(activeBatchObj.batch.helpers);
      }
    }
  }, [activeBatchObj?.job?.id, activeBatchObj?.batch?.batchId, activeBatchObj?.batch?.worker]);

  const handlePcsPerCrateChange = (val: string) => {
    setPcsPerCrateOverride(val);
    if (activeBatchObj) {
      const parsed = parseInt(val, 10);
      if (!isNaN(parsed) && parsed > 0) {
        const updatedJobs = state.jobs.map((j) => {
          if (j.id === activeBatchObj.job.id) {
            return {
              ...j,
              pcsPerCrateForming: parsed
            };
          }
          return j;
        });
        onSaveState({
          ...state,
          jobs: updatedJobs
        });
      }
    }
  };

  // Helper function to calculate exact cutting metrics and net pieces per crate
  const getJobCuttingMetrics = (j: Job | undefined | null) => {
    if (!j) {
      return {
        totalCutCrates: 0,
        rawStdCutPcs: 10000,
        cuttingRejectedPcs: 0,
        totalNetPieces: 0,
        netPcsPerCrate: 10000,
        hasRejectionDeduction: false
      };
    }
    const cuttingBatches = (j.runningBatches || []).filter(
      (b) => b.stage === 'Cutting' || b.machine?.startsWith('Cutting')
    );
    const totalCutCrates = cuttingBatches.reduce((sum, b) => sum + (Number(b.producedQty) || 0), 0);
    const rawStdCutPcs = Number(j.pcsPerCrateCutting) || state.crateCapacityMaster?.[j.product]?.cuttingPcs || 10000;
    const cuttingRejectedPcs = Number(j.cuttingRejectedPcs) || Number(j.cuttingScrapPcs) || 0;
    const availCrates = Number(j.availableCuttingCrates) || 0;

    // Net pieces per cutting crate: Calculate based on ACTUAL cut output if possible (strict whole integers)
    let netPcsPerCrate = rawStdCutPcs;
    const totalActualPieces = cuttingBatches.reduce((sum, b) => sum + (Number(b.producedPieces) || 0), 0);
    if (totalActualPieces > 0 && totalCutCrates > 0) {
      netPcsPerCrate = Math.round(totalActualPieces / totalCutCrates);
    } else if (j.totalCutPieces && Number(j.totalCutPieces) > 0 && (totalCutCrates > 0 || availCrates > 0)) {
      const denom = totalCutCrates || availCrates || 1;
      netPcsPerCrate = Math.round(Number(j.totalCutPieces) / denom);
    }

    // Total net flat blanks available:
    let totalNetPieces = 0;
    if (availCrates > 0) {
      totalNetPieces = availCrates * netPcsPerCrate;
    } else if (j.totalCutPieces !== undefined && Number(j.totalCutPieces) > 0) {
      totalNetPieces = Number(j.totalCutPieces);
    } else if (totalCutCrates > 0) {
      totalNetPieces = Math.max(0, (totalCutCrates * rawStdCutPcs) - cuttingRejectedPcs);
    } else {
      totalNetPieces = availCrates * rawStdCutPcs;
    }

    const hasRejectionDeduction = cuttingRejectedPcs > 0 && totalNetPieces < ((totalCutCrates || availCrates || 0) * rawStdCutPcs);

    return {
      totalCutCrates,
      rawStdCutPcs,
      cuttingRejectedPcs,
      totalNetPieces,
      netPcsPerCrate: Math.max(1, netPcsPerCrate),
      hasRejectionDeduction
    };
  };

  const activeJobMetrics = getJobCuttingMetrics(activeBatchObj?.job);
  const standardCutPcs = activeJobMetrics.netPcsPerCrate;
  const standardFormPcs = activeBatchObj?.job.pcsPerCrateForming || (activeBatchObj ? state.crateCapacityMaster?.[activeBatchObj.job.product]?.formingPcs : 7000) || 7000;
  const effectiveFormPcs = pcsPerCrateOverride !== '' ? (parseInt(pcsPerCrateOverride, 10) || standardFormPcs) : standardFormPcs;
  const expansionRatio = (standardCutPcs / effectiveFormPcs).toFixed(2);

  const handleStartOrTopup = (e: React.FormEvent) => {
    e.preventDefault();
    if (!operatorName.trim()) {
      showToast('error', '⚠️ Mandatory: Forming Operator Name is required!');
      return;
    }
    if (!selectedPendingJobId) {
      showToast('error', '⚠️ Please select a Cut Crates Job from queue!');
      return;
    }
    const cratesCount = parseInt(issueCratesQty, 10) || 0;
    if (cratesCount <= 0) {
      showToast('error', '⚠️ Please enter valid crates quantity to issue!');
      return;
    }

    const job = jobs.find((j) => j.id === selectedPendingJobId);
    if (!job || (job.availableCuttingCrates || 0) < cratesCount) {
      showToast('error', `⚠️ Insufficient cut crates! Available: ${job?.availableCuttingCrates || 0}`);
      return;
    }

    // Check if machine is running another job
    const activeRunning = activeBatches.find((b) => b.batch.status === 'Running');
    if (activeRunning && activeRunning.job.id !== job.id) {
      showToast(
        'error',
        `⚠️ MACHINE BUSY: [${selectedMachine}] is currently running Job [${activeRunning.job.id}]. Finish or Hold it before starting Job [${job.id}].`
      );
      return;
    }

    const effectiveStartTime = showManualTimeOverride && logSheetStartTime.trim() ? logSheetStartTime.trim() : new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const effectiveDate = showManualTimeOverride && logSheetDate.trim() ? logSheetDate.trim() : new Date().toISOString().split('T')[0];
    const nowTime = effectiveStartTime;
    const jobMetrics = getJobCuttingMetrics(job);
    let netCutPcsPerCrate = jobMetrics.netPcsPerCrate;

    // Robust fallback for selectedCuttingBatchId to resolve visual/state selection desync
    let activeCuttingBatchId = selectedCuttingBatchId;
    if (!activeCuttingBatchId) {
      const selectableLotsList: any[] = [];
      const cuttingBatchesList = (job.runningBatches || []).filter(b => b.stage === 'Cutting' || b.machine?.startsWith('Cutting'));
      cuttingBatchesList.forEach(cb => {
        const totalP = cb.producedQty || 0;
        const consumedP = cb.consumedQty || 0;
        if (cb.slices && cb.slices.length > 0) {
          cb.slices.forEach(slice => {
            const sliceRemaining = Math.max(0, (slice.producedQty || 0) - (slice.consumedQty || 0));
            if (sliceRemaining > 0) {
              selectableLotsList.push({ id: slice.sliceId });
            }
          });
        } else {
          const remP = Math.max(0, totalP - consumedP);
          if (remP > 0) {
            selectableLotsList.push({ id: cb.batchId });
          }
        }
      });
      // Also check wipLots remaining stock
      (state.wipLots || []).forEach(lot => {
        const isMatch = lot.jobId === job.id || (job.parentJobId && lot.jobId === job.parentJobId);
        if (isMatch && lot.stage === 'Cutting' && (lot.remainingQty || 0) > 0) {
          selectableLotsList.push({ id: lot.id });
        }
      });
      if (selectableLotsList.length > 0) {
        activeCuttingBatchId = selectableLotsList[0].id;
      }
    }

    if (activeCuttingBatchId) {
      const specificBatch = (job.runningBatches || []).find(b => b.batchId === activeCuttingBatchId);
      if (specificBatch && (specificBatch.producedQty || 0) > 0 && (specificBatch.producedPieces || 0) > 0) {
        netCutPcsPerCrate = (specificBatch.producedPieces || 0) / (specificBatch.producedQty || 1);
      } else {
        // Check slices
        for (const b of (job.runningBatches || [])) {
          const slice = (b.slices || []).find(s => s.sliceId === activeCuttingBatchId);
          if (slice && (slice.producedQty || 0) > 0 && (slice.producedPieces || 0) > 0) {
            netCutPcsPerCrate = (slice.producedPieces || 0) / (slice.producedQty || 1);
            break;
          }
        }
      }
    }

    let issuedInputPieces = Math.round(cratesCount * netCutPcsPerCrate);

    // Dynamic preservation logic: If the operator is issuing the ENTIRE remaining available cutting crates of the job,
    // let's issue the EXACT remaining piece count to avoid any decimal or average rounding mismatch!
    const isIssuingAllJobCrates = cratesCount === (job.availableCuttingCrates || 0);
    const totalCutPiecesOfJob = job.totalCutPieces || 0;
    const totalAlreadyIssuedPiecesOfJob = (job.runningBatches || []).filter(b => b.stage === 'Forming' || b.machine?.startsWith('Forming')).reduce((sum, b) => sum + (b.inputPieces || 0), 0);
    const remainingPiecesInJob = Math.max(0, totalCutPiecesOfJob - totalAlreadyIssuedPiecesOfJob);

    if (isIssuingAllJobCrates && remainingPiecesInJob > 0) {
      issuedInputPieces = remainingPiecesInJob;
    } else if (activeCuttingBatchId) {
      const specificBatch = (job.runningBatches || []).find(b => b.batchId === activeCuttingBatchId);
      if (specificBatch) {
        const totalP = specificBatch.producedPieces || 0;
        const totalCrates = specificBatch.producedQty || 1;
        const alreadyConsumedCrates = specificBatch.consumedQty || 0;
        const isConsumingAllRemainingBatchCrates = (cratesCount + alreadyConsumedCrates) >= totalCrates;
        if (isConsumingAllRemainingBatchCrates) {
          const alreadyConsumedPieces = (job.runningBatches || [])
            .filter(b => (b.stage === 'Forming' || b.machine?.startsWith('Forming')) && b.sourceLotId?.includes(activeCuttingBatchId))
            .reduce((sum, b) => sum + (b.inputPieces || 0), 0);
          const remPieces = Math.max(0, totalP - alreadyConsumedPieces);
          if (remPieces > 0) {
            issuedInputPieces = remPieces;
          }
        }
      }
    }

    let remDeduct = cratesCount;
    // First Pass: Deduct from the selected lot/slice first
    let modifiedCuttingBatches = (job.runningBatches || []).map((b) => {
      if ((b.stage === 'Cutting' || b.machine?.startsWith('Cutting')) && remDeduct > 0) {
        if (b.slices && b.slices.length > 0) {
          const updatedSlices = b.slices.map(slice => {
            if (remDeduct > 0 && activeCuttingBatchId && slice.sliceId === activeCuttingBatchId) {
              const sliceTotal = slice.producedQty || 0;
              const sliceConsumed = slice.consumedQty || 0;
              const sliceRem = Math.max(0, sliceTotal - sliceConsumed);
              
              if (sliceRem > 0) {
                const dec = Math.min(sliceRem, remDeduct);
                remDeduct -= dec;
                return { ...slice, consumedQty: sliceConsumed + dec };
              }
            }
            return slice;
          });
          
          const totalSlicesConsumed = updatedSlices.reduce((sum, s) => sum + (s.consumedQty || 0), 0);
          
          let extraBatchConsumed = 0;
          if (remDeduct > 0 && activeCuttingBatchId === b.batchId) {
            const slicesTotalP = b.slices.reduce((sum, s) => sum + (s.producedQty || 0), 0);
            const slicesConsumedP = b.slices.reduce((sum, s) => sum + (s.consumedQty || 0), 0);
            const untrackedProduced = Math.max(0, (b.producedQty || 0) - slicesTotalP);
            const untrackedConsumed = Math.max(0, (b.consumedQty || 0) - slicesConsumedP);
            const untrackedRemaining = Math.max(0, untrackedProduced - untrackedConsumed);

            if (untrackedRemaining > 0) {
              const dec = Math.min(untrackedRemaining, remDeduct);
              remDeduct -= dec;
              extraBatchConsumed = dec;
            }
          }

          const initialUntrackedConsumed = Math.max(0, (b.consumedQty || 0) - b.slices.reduce((sum, s) => sum + (s.consumedQty || 0), 0));

          return {
            ...b,
            consumedQty: totalSlicesConsumed + initialUntrackedConsumed + extraBatchConsumed,
            slices: updatedSlices
          };
        } else {
          if (remDeduct > 0 && activeCuttingBatchId === b.batchId) {
            const totalP = b.producedQty || 0;
            const consumedP = b.consumedQty || 0;
            const remP = Math.max(0, totalP - consumedP);
            
            if (remP > 0) {
              const dec = Math.min(remP, remDeduct);
              remDeduct -= dec;
              return { ...b, consumedQty: consumedP + dec };
            }
          }
        }
      }
      return b;
    });

    // Second Pass: If there is still remDeduct > 0, deduct from ANY other cutting batches/slices of this job
    if (remDeduct > 0) {
      modifiedCuttingBatches = modifiedCuttingBatches.map((b) => {
        if ((b.stage === 'Cutting' || b.machine?.startsWith('Cutting')) && remDeduct > 0) {
          if (b.slices && b.slices.length > 0) {
            const updatedSlices = b.slices.map(slice => {
              if (remDeduct > 0) {
                const sliceTotal = slice.producedQty || 0;
                const sliceConsumed = slice.consumedQty || 0;
                const sliceRem = Math.max(0, sliceTotal - sliceConsumed);
                
                if (sliceRem > 0) {
                  const dec = Math.min(sliceRem, remDeduct);
                  remDeduct -= dec;
                  return { ...slice, consumedQty: sliceConsumed + dec };
                }
              }
              return slice;
            });
            
            const totalSlicesConsumed = updatedSlices.reduce((sum, s) => sum + (s.consumedQty || 0), 0);
            
            let extraBatchConsumed = 0;
            const slicesTotalP = b.slices.reduce((sum, s) => sum + (s.producedQty || 0), 0);
            const slicesConsumedP = b.slices.reduce((sum, s) => sum + (s.consumedQty || 0), 0);
            const untrackedProduced = Math.max(0, (b.producedQty || 0) - slicesTotalP);
            const untrackedConsumed = Math.max(0, (b.consumedQty || 0) - slicesConsumedP);
            const untrackedRemaining = Math.max(0, untrackedProduced - untrackedConsumed);

            if (remDeduct > 0 && untrackedRemaining > 0) {
              const dec = Math.min(untrackedRemaining, remDeduct);
              remDeduct -= dec;
              extraBatchConsumed = dec;
            }

            const initialUntrackedConsumed = Math.max(0, (b.consumedQty || 0) - b.slices.reduce((sum, s) => sum + (s.consumedQty || 0), 0));

            return {
              ...b,
              consumedQty: totalSlicesConsumed + initialUntrackedConsumed + extraBatchConsumed,
              slices: updatedSlices
            };
          } else {
            const totalP = b.producedQty || 0;
            const consumedP = b.consumedQty || 0;
            const remP = Math.max(0, totalP - consumedP);
            
            if (remP > 0) {
              const dec = Math.min(remP, remDeduct);
              remDeduct -= dec;
              return { ...b, consumedQty: consumedP + dec };
            }
          }
        }
        return b;
      });
    }

    // Deep mapping & robust deduction from central WipLots
    let remWipDeduct = cratesCount;
    // First Pass: Deduct from the selected target lot first
    let updatedWipLots = (state.wipLots || []).map(lot => {
      const isMatchingJob = lot.jobId === job.id || 
                            (job.parentJobId && lot.jobId === job.parentJobId) ||
                            (lot.jobId && lot.jobId.startsWith(job.id.split('-')[0]));
      
      if (isMatchingJob && lot.stage === 'Cutting' && remWipDeduct > 0 && activeCuttingBatchId) {
        const lotTimestamp = lot.id.split('-').slice(-2).join('-');
        const activeTimestamp = activeCuttingBatchId ? activeCuttingBatchId.split('-').slice(-2).join('-') : '';
        
        const isTargetLot = lot.id === activeCuttingBatchId || 
                            lot.id.replace('LOT-CUT', 'SLC-CUT') === activeCuttingBatchId ||
                            activeCuttingBatchId.replace('SLC-CUT', 'LOT-CUT') === lot.id ||
                            (lotTimestamp && activeTimestamp && lotTimestamp === activeTimestamp);

        if (isTargetLot) {
          const rem = lot.remainingQty || 0;
          if (rem > 0) {
            const dec = Math.min(rem, remWipDeduct);
            remWipDeduct -= dec;
            return {
              ...lot,
              consumedQty: (lot.consumedQty || 0) + dec,
              remainingQty: Math.max(0, (lot.remainingQty || 0) - dec)
            };
          }
        }
      }
      return lot;
    });

    // Second Pass: If there is still remWipDeduct > 0, deduct from any other matching WIP lots of the same job
    if (remWipDeduct > 0) {
      updatedWipLots = updatedWipLots.map(lot => {
        const isMatchingJob = lot.jobId === job.id || 
                              (job.parentJobId && lot.jobId === job.parentJobId) ||
                              (lot.jobId && lot.jobId.startsWith(job.id.split('-')[0]));
        
        if (isMatchingJob && lot.stage === 'Cutting' && remWipDeduct > 0) {
          const rem = lot.remainingQty || 0;
          if (rem > 0) {
            const dec = Math.min(rem, remWipDeduct);
            remWipDeduct -= dec;
            return {
              ...lot,
              consumedQty: (lot.consumedQty || 0) + dec,
              remainingQty: Math.max(0, (lot.remainingQty || 0) - dec)
            };
          }
        }
        return lot;
      });
    }

    if (activeCuttingBatchId && remDeduct > 0 && remWipDeduct > 0 && (Number(job.availableCuttingCrates) || 0) < cratesCount) {
      showToast('error', `⚠️ Insufficient crates in selected Cutting Lot! Remaining: ${cratesCount - Math.min(remDeduct, remWipDeduct)}, Requested: ${cratesCount}`);
      return;
    }

    // Find worker name and ID of selected lot for provenance
    let selectedCuttingLotWorker = '';
    const cuttingBatchesForJob = (job.runningBatches || []).filter((b) => b.stage === 'Cutting' || b.machine?.startsWith('Cutting'));
    for (const cb of cuttingBatchesForJob) {
      if (cb.slices && cb.slices.length > 0) {
        const matchingSlice = cb.slices.find(s => s.sliceId === activeCuttingBatchId);
        if (matchingSlice) {
          selectedCuttingLotWorker = matchingSlice.operator;
          break;
        }
      }
      if (cb.batchId === selectedCuttingBatchId) {
        selectedCuttingLotWorker = cb.worker;
        break;
      }
    }
    if (!selectedCuttingLotWorker) {
      const matchWip = (state.wipLots || []).find(l => l.id === selectedCuttingBatchId);
      if (matchWip) selectedCuttingLotWorker = matchWip.producedByOperator;
    }

    let updatedJobs: Job[] = [];
    let logMessage = '';
    if (activeRunning && activeRunning.job.id === job.id) {
      // Same-job Top-up
      updatedJobs = jobs.map((j) => {
        if (j.id !== job.id) return j;
        return {
          ...j,
          availableCuttingCrates: Math.max(0, (j.availableCuttingCrates || 0) - cratesCount),
          runningBatches: modifiedCuttingBatches.map((b) => {
            if (b.batchId !== activeRunning.batch.batchId) return b;
            const currentOps = b.sourceOperator || '';
            const newOp = selectedCuttingLotWorker || '';
            const nextSourceOperator = currentOps 
              ? (currentOps.split(', ').includes(newOp) ? currentOps : `${currentOps}, ${newOp}`)
              : newOp;

            const currentLots = b.sourceLotId || '';
            const newLotId = activeCuttingBatchId || '';
            const nextSourceLotId = currentLots
              ? (currentLots.split(', ').includes(newLotId) ? currentLots : `${currentLots}, ${newLotId}`)
              : newLotId;

            return {
              ...b,
              sourceLotId: nextSourceLotId || undefined,
              sourceOperator: nextSourceOperator || undefined,
              issuedQty: (b.issuedQty || 0) + cratesCount,
              inputPieces: (b.inputPieces || 0) + issuedInputPieces,
              pcsPerCrate: netCutPcsPerCrate
            };
          })
        };
      });
      logMessage = `Forming Top-up on ${selectedMachine} (+${cratesCount} Crates = +${issuedInputPieces.toLocaleString()} Net Blanks Added from Lot ${activeCuttingBatchId || 'Cut'} by ${selectedCuttingLotWorker || 'Operator'})`;
      showToast('success', `✅ Top-up Successful! Added ${cratesCount} crates (${issuedInputPieces.toLocaleString()} Blanks) to Job ${job.id} on ${selectedMachine}.`);
    } else {
      // Fresh batch
      const master = getNumberingMaster(state.seriesConfig);
      const batchId = generateFormingBatchId(job.id, job.runningBatches || [], master);
      const upstreamBatchId = activeCuttingBatchId || job.tracedLots?.Cutting || job.tracedLots?.Slitting || job.id;
      const newBatch: RunningBatch = {
        batchId,
        stage: 'Forming',
        machine: selectedMachine,
        shift,
        startTime: nowTime,
        status: 'Running',
        parentBatchId: upstreamBatchId,
        sourceLotId: activeCuttingBatchId || undefined,
        sourceOperator: selectedCuttingLotWorker || undefined,
        issuedQty: cratesCount,
        inputCrates: cratesCount,
        inputPieces: issuedInputPieces,
        producedQty: 0,
        pcsPerCrate: netCutPcsPerCrate,
        worker: operatorName.trim().toUpperCase(),
        user: currentSupervisor,
        supervisor: currentSupervisor
      };
      updatedJobs = jobs.map((j) => {
        if (j.id !== job.id) return j;
        const preserveLaterStage = j.stage === 'QC' || j.stage === 'Packing' || j.stage === 'Dispatched';
        return {
          ...j,
          stage: preserveLaterStage ? j.stage : 'Forming',
          tracedLots: { ...(j.tracedLots || {}), Forming: batchId, Cutting: activeCuttingBatchId || j.tracedLots?.Cutting },
          availableCuttingCrates: Math.max(0, (j.availableCuttingCrates || 0) - cratesCount),
          runningBatches: [...modifiedCuttingBatches, newBatch]
        };
      });
      logMessage = `Started Forming on ${selectedMachine} (${cratesCount} Crates = ${issuedInputPieces.toLocaleString()} Net Blanks Issued from ${selectedCuttingLotWorker ? `${selectedCuttingLotWorker}'s Cut Lot` : 'Cut Queue'} @ ${netCutPcsPerCrate.toLocaleString()} pcs/crate) | Op: ${operatorName.toUpperCase()} | Sup: ${currentSupervisor}`;
      setSelectedActiveBatchId(batchId);
      showToast('success', `✅ Forming Job ${job.id} Loaded on ${selectedMachine} (${cratesCount} Crates = ${issuedInputPieces.toLocaleString()} Net Blanks)!`);
    }

    const newLog = {
      jobId: job.id,
      product: job.product,
      stage: 'Forming',
      machine: selectedMachine,
      shift,
      action: logMessage,
      worker: operatorName.toUpperCase(),
      user: currentSupervisor,
      startTime: nowTime,
      rawDate: effectiveDate,
      timestamp: new Date().toLocaleString()
    };

    const { floorWorkers, deptWorkers } = autoRegisterWorker(state, operatorName, 'Forming', selectedMachine, shift);

    onSaveState({
      ...state,
      jobs: updatedJobs,
      wipLots: updatedWipLots,
      floorWorkers,
      deptWorkers,
      logs: [...state.logs, newLog]
    });

    setIssueCratesQty('');
    setSelectedPendingJobId('');
    setSelectedCuttingBatchId(''); // Clear lot ID selection after starting/top-up
    setLogSheetStartTime('');
    setShowManualTimeOverride(false);
    setShowManualStopTimeOverride(false);
  };

  const handleConfirmForwardToQC = () => {
    if (!activeBatchObj) return;
    const qty = parseFloat(forwardQtyInput) || 0;
    if (qty <= 0) {
      showToast('error', '⚠️ Please enter a valid crates quantity to forward!');
      return;
    }

    const { job, batch } = activeBatchObj;
    const forwardedFormedPcs = Math.round(qty * effectiveFormPcs);

    // Dynamic conversion standards: Forming capacity per crate
    const inputCrates = batch.issuedQty || 0;
    const totalInputPieces = batch.inputPieces || (inputCrates * standardCutPcs);
    const prevProducedPieces = batch.producedPieces || 0;
    const prevProducedCrates = batch.producedQty || 0;
    const cumulativeOutputPieces = prevProducedPieces + forwardedFormedPcs;
    const cumulativeOutputCrates = prevProducedCrates + qty;

    // Strict piece-count mass-balance audit check removed to allow volume expansion flexibility.

    const updatedJobs = jobs.map((j) => {
      if (j.id !== job.id) return j;
      return {
        ...j,
        pcsPerCrateForming: effectiveFormPcs,
        availableFormingCrates: Math.max(0, (j.availableFormingCrates || 0) - qty),
        availableForQcCrates: (j.availableForQcCrates || 0) + qty,
        isReadyForQcInspection: true,
        totalFormedPieces: (j.totalFormedPieces || 0) + forwardedFormedPcs,
        runningBatches: (j.runningBatches || []).map((b) => {
          if (b.batchId !== batch.batchId) return b;
          return {
            ...b,
            producedQty: (b.producedQty || 0) + qty,
            pcsPerCrate: effectiveFormPcs,
            producedPieces: (b.producedPieces || 0) + forwardedFormedPcs
          };
        })
      };
    });

    const newLog = {
      jobId: job.id,
      product: job.product,
      stage: 'Forming Forward',
      machine: selectedMachine,
      shift: batch.shift,
      action: `⚡ Partial Forward: ${qty} Formed Crates (= ${(forwardedFormedPcs ?? 0).toLocaleString()} 3D Pieces) forwarded to QC Desk (Batch #${batch.batchId})`,
      worker: batch.worker,
      user: 'form_user',
      rawDate: new Date().toISOString().split('T')[0],
      timestamp: new Date().toLocaleString()
    };

    onSaveState({
      ...state,
      jobs: updatedJobs,
      logs: [...state.logs, newLog]
    });

    setIsForwardModalOpen(false);
    setForwardQtyInput('');
    showToast('success', `✅ Forwarded ${qty} Formed Crates (${(forwardedFormedPcs ?? 0).toLocaleString()} 3D Pcs) to QC Desk!`);
  };

  const handleConfirmQuickUnissue = () => {
    if (!activeBatchObj) return;
    const qty = parseInt(unissueQtyInput, 10) || 0;
    if (qty <= 0) {
      showToast('error', '⚠️ Please enter a valid quantity of crates to return!');
      return;
    }
    const { job, batch } = activeBatchObj;
    const curIssued = batch.issuedQty || 0;

    // Safety check based on actual unused remaining crates to prevent stock doubling
    const jobMetrics = getJobCuttingMetrics(job);
    const stdCutPcs = jobMetrics.netPcsPerCrate || 10000;
    const totalInputPieces = batch.inputPieces || (curIssued * stdCutPcs);
    const producedPieces = batch.producedPieces || 0;
    const scrapPieces = batch.scrapPcs || 0;
    const usedPieces = producedPieces + scrapPieces;
    const remainingPieces = Math.max(0, totalInputPieces - usedPieces);
    const remainingCrates = Math.max(0, Math.floor(remainingPieces / stdCutPcs));

    if (qty > remainingCrates) {
      showToast('error', `⚠️ Cannot un-issue more than unused crates (${remainingCrates}) at machine (Used: ${producedPieces.toLocaleString()} Pcs).`);
      return;
    }

    const remaining = curIssued - qty;
    const targetSourceLotId = unissueTargetLotId || batch.sourceLotId || batch.parentBatchId;
    let remAddUnissue = qty;
    const updatedJobs = jobs.map((j) => {
      if (j.id !== job.id) return j;
      const updatedBatches = (j.runningBatches || [])
        .map((b) => {
          if (b.batchId === batch.batchId) {
            const originalInputPieces = b.inputPieces || (curIssued * stdCutPcs);
            const nextInputPieces = Math.max(0, originalInputPieces - (qty * stdCutPcs));
            return { 
              ...b, 
              issuedQty: remaining, 
              inputPieces: nextInputPieces,
              status: remaining === 0 ? 'Cancelled' : b.status
            };
          }
          if ((b.stage === 'Cutting' || b.machine?.startsWith('Cutting')) && remAddUnissue > 0) {
            if (b.slices && b.slices.length > 0) {
              let restoredFromBatch = 0;
              const targetSliceIds = targetSourceLotId ? targetSourceLotId.split(',').map(s => s.trim()).filter(Boolean) : [];
              // Pass 1: Restore to specific matching source slice first (e.g. Tushar's slice)
              let updatedSlices = b.slices.map(slice => {
                if (remAddUnissue > 0 && targetSliceIds.length > 0 && targetSliceIds.includes(slice.sliceId)) {
                  const sliceConsumed = slice.consumedQty || 0;
                  const restore = Math.min(sliceConsumed, remAddUnissue);
                  if (restore > 0) {
                    remAddUnissue -= restore;
                    restoredFromBatch += restore;
                    return { ...slice, consumedQty: sliceConsumed - restore };
                  }
                }
                return slice;
              });
              // Pass 2: If still remaining, restore across slices in reverse order ONLY if NO target lot was specified
              if (remAddUnissue > 0 && (!unissueTargetLotId || targetSliceIds.length === 0)) {
                updatedSlices = [...updatedSlices].reverse().map(slice => {
                  if (remAddUnissue > 0) {
                    const sliceConsumed = slice.consumedQty || 0;
                    const restore = Math.min(sliceConsumed, remAddUnissue);
                    if (restore > 0) {
                      remAddUnissue -= restore;
                      restoredFromBatch += restore;
                      return { ...slice, consumedQty: sliceConsumed - restore };
                    }
                  }
                  return slice;
                }).reverse();
              }
              
              // Pass 3: If still remaining and target lot is the batch level ID (or generic fallback)
              let restoredFromBatchLevel = 0;
              if (remAddUnissue > 0) {
                const totalSlicesConsumed = updatedSlices.reduce((sum, s) => sum + (s.consumedQty || 0), 0);
                const untrackedConsumed = Math.max(0, (b.consumedQty || 0) - totalSlicesConsumed);
                if (untrackedConsumed > 0 && (targetSliceIds.length === 0 || targetSliceIds.includes(b.batchId))) {
                  const restore = Math.min(untrackedConsumed, remAddUnissue);
                  remAddUnissue -= restore;
                  restoredFromBatchLevel += restore;
                }
              }

              if (restoredFromBatch > 0 || restoredFromBatchLevel > 0) {
                return { ...b, consumedQty: Math.max(0, (b.consumedQty || 0) - restoredFromBatch - restoredFromBatchLevel), slices: updatedSlices };
              }
            } else {
              const targetBatchIds = targetSourceLotId ? targetSourceLotId.split(',').map(s => s.trim()).filter(Boolean) : [];
              if (targetBatchIds.length === 0 || targetBatchIds.includes(b.batchId) || remAddUnissue > 0) {
                const consumedP = b.consumedQty || 0;
                const restore = Math.min(consumedP, remAddUnissue);
                if (restore > 0) {
                  remAddUnissue -= restore;
                  return { ...b, consumedQty: consumedP - restore };
                }
              }
            }
          }
          return b;
        })
        .filter((b) => (b.issuedQty || 0) > 0 || (b.producedQty || 0) > 0 || (b.consumedQty || 0) > 0 || b.status === 'Cancelled' || b.status === 'Completed');
      const nextCutCrates = (j.availableCuttingCrates || 0) + qty;
      const jobMetrics = getJobCuttingMetrics(j);
      const limitCrates = jobMetrics.totalCutCrates || j.totalCutCrates || nextCutCrates;
      const cappedCutCrates = Math.min(nextCutCrates, limitCrates);
      return {
        ...j,
        availableCuttingCrates: cappedCutCrates,
        runningBatches: updatedBatches
      };
    });

    // Also restore wipLots if applicable
    let remWipUnissue = qty;
    const targetWipIds = targetSourceLotId ? targetSourceLotId.split(',').map(s => s.trim()).filter(Boolean) : [];
    const updatedWipLots = (state.wipLots || []).map(lot => {
      const isMatchingJob = lot.jobId === job.id || 
                            (job.parentJobId && lot.jobId === job.parentJobId) ||
                            (lot.jobId && lot.jobId.startsWith(job.id.split('-')[0]));

      if (isMatchingJob && lot.stage === 'Cutting' && remWipUnissue > 0) {
        const lotTimestamp = lot.id.split('-').slice(-2).join('-');
        
        const isTargetLot = targetWipIds.length === 0 || 
                            targetWipIds.some(targetId => {
                              const activeTimestamp = targetId.split('-').slice(-2).join('-');
                              return lot.id === targetId || 
                                     lot.id.replace('LOT-CUT', 'SLC-CUT') === targetId ||
                                     targetId.replace('SLC-CUT', 'LOT-CUT') === lot.id ||
                                     (lotTimestamp && activeTimestamp && lotTimestamp === activeTimestamp);
                            });

        if (isTargetLot) {
          const consumed = lot.consumedQty || 0;
          const restore = Math.min(consumed, remWipUnissue);
          if (restore > 0) {
            remWipUnissue -= restore;
            return {
              ...lot,
              consumedQty: Math.max(0, lot.consumedQty - restore),
              remainingQty: (lot.remainingQty || 0) + restore
            };
          }
        }
      }
      return lot;
    });

    const newLog = {
      jobId: job.id,
      product: job.product,
      stage: 'Forming Un-issue',
      machine: selectedMachine,
      shift: batch.shift,
      action: `↩️ Quick Un-issue: ${qty} Cut Crates returned to ${batch.sourceOperator ? `${batch.sourceOperator}'s Cutting Lot` : 'Cutting Stock'} (Remaining in Forming: ${remaining})`,
      worker: batch.worker,
      user: 'form_user',
      rawDate: new Date().toISOString().split('T')[0],
      timestamp: new Date().toLocaleString()
    };

    onSaveState({
      ...state,
      jobs: updatedJobs,
      wipLots: updatedWipLots,
      logs: [...state.logs, newLog]
    });

    setIsUnissueModalOpen(false);
    setUnissueQtyInput('');
    setUnissueTargetLotId('');
    if (remaining === 0) {
      setSelectedActiveBatchId('');
    }
    showToast('success', `✅ Returned ${qty} Cut Crates back to Cutting Stock!`);
  };

  const handleConfirmShiftHandover = (handoverData: {
    relievedByOperator: string;
    helpers?: string[];
    nextShift: 'DAY' | 'NIGHT' | string;
    handoverTime: string;
    meterReading: number;
    sliceProducedQty: number;
    sliceProducedPieces?: number;
    sliceScrapQty: number;
    handoverNotes: string;
  }) => {
    if (!activeBatchObj) return;
    const { job, batch } = activeBatchObj;

    const nextHelpers = handoverData.helpers && handoverData.helpers.length > 0 ? handoverData.helpers : assignedHelpers;
    const grossPiecesSlice = handoverData.sliceProducedPieces || (handoverData.sliceProducedQty * effectiveFormPcs);
    const scrapPcsSlice = handoverData.sliceScrapQty || 0;
    // Net OK Formed Pieces for the slice (subtracting defect/scrap pieces to prevent inflation)
    const netProducedPiecesSlice = Math.max(0, grossPiecesSlice - scrapPcsSlice);

    // Strict piece-count mass-balance validation for Shift Handover:
    const inputCrates = batch.issuedQty || 0;
    const totalInputPieces = batch.inputPieces || (inputCrates * standardCutPcs);
    const prevProducedPieces = batch.producedPieces || 0;
    const prevScrapPieces = batch.scrapPcs || 0;
    const totalConsumedPieces = prevProducedPieces + netProducedPiecesSlice + prevScrapPieces + scrapPcsSlice;

    if (totalConsumedPieces > totalInputPieces + 100) {
      showToast(
        'error',
        `❌ Shift Handover Blocked: OK (${netProducedPiecesSlice.toLocaleString()}) + Defect (${scrapPcsSlice.toLocaleString()}) + Prior exceeds cutting input (${totalInputPieces.toLocaleString()} Pcs) by ${(totalConsumedPieces - totalInputPieces).toLocaleString()} pcs!`
      );
      return;
    }

    const newSlice: OperatorRunSlice = {
      sliceId: `SLICE-FORM-${Date.now()}`,
      operator: batch.worker,
      relievedByOperator: handoverData.relievedByOperator,
      shift: batch.shift || 'DAY',
      date: new Date().toISOString().split('T')[0],
      machine: selectedMachine,
      stage: 'Forming',
      startTime: batch.startTime,
      handoverTime: handoverData.handoverTime,
      startMeterReading: batch.startMeterReading || batch.meterReading,
      endMeterReading: handoverData.meterReading,
      strokeCount: handoverData.meterReading,
      producedQty: handoverData.sliceProducedQty,
      producedPieces: netProducedPiecesSlice,
      scrapQty: scrapPcsSlice,
      scrapPcs: scrapPcsSlice,
      notes: handoverData.handoverNotes,
      helpers: nextHelpers,
      helperCount: nextHelpers.length,
      handoverConfirmed: true
    };

    const handoverRecord: ShiftHandoverRecord = {
      id: `HO-FORM-${Date.now()}`,
      timestamp: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true }),
      date: new Date().toISOString().split('T')[0],
      jobId: job.id,
      batchId: batch.batchId,
      department: 'Forming',
      machine: selectedMachine,
      outgoingOperator: batch.worker,
      relievedByOperator: handoverData.relievedByOperator,
      currentShift: batch.shift || 'DAY',
      nextShift: handoverData.nextShift,
      meterReading: handoverData.meterReading,
      producedQty: handoverData.sliceProducedQty,
      producedPieces: netProducedPiecesSlice,
      scrapQty: scrapPcsSlice,
      notes: handoverData.handoverNotes,
      helpers: nextHelpers
    };

    const updatedBatches = (job.runningBatches || []).map((b) => {
      if (b.batchId === batch.batchId) {
        return {
          ...b,
          worker: handoverData.relievedByOperator,
          shift: handoverData.nextShift,
          meterReading: handoverData.meterReading,
          startMeterReading: handoverData.meterReading,
          producedQty: (b.producedQty || 0) + handoverData.sliceProducedQty,
          producedPieces: (b.producedPieces || 0) + netProducedPiecesSlice,
          scrapPcs: (b.scrapPcs || 0) + scrapPcsSlice,
          helpers: nextHelpers,
          helperCount: nextHelpers.length,
          slices: [...(b.slices || []), newSlice]
        };
      }
      return b;
    });

    const updatedJobs = jobs.map((j) => {
      if (j.id !== job.id) return j;
      return {
        ...j,
        availableFormingCrates: (j.availableFormingCrates || 0) + handoverData.sliceProducedQty,
        totalFormedPieces: (j.totalFormedPieces || 0) + netProducedPiecesSlice,
        formingScrapPcs: (j.formingScrapPcs || 0) + scrapPcsSlice,
        formingRejectedPcs: (j.formingRejectedPcs || 0) + scrapPcsSlice,
        runningBatches: updatedBatches
      };
    });

    const handoverLog: LogEntry = {
      jobId: job.id,
      product: job.product,
      stage: 'Forming',
      machine: selectedMachine,
      shift: handoverData.nextShift,
      action: `🔄 Shift Handover: Operator [${batch.worker}] handed over active run [${batch.batchId}] to [${handoverData.relievedByOperator}] (${handoverData.nextShift}). Locked slice: ${handoverData.sliceProducedQty} Formed Crates, ${handoverData.sliceScrapQty} Defect Pcs, Meter: ${handoverData.meterReading || 'N/A'}.`,
      worker: handoverData.relievedByOperator,
      user: 'forming_supervisor',
      rawDate: new Date().toISOString().split('T')[0],
      timestamp: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })
    };

    onSaveState({
      ...state,
      jobs: updatedJobs,
      shiftHandovers: [handoverRecord, ...(state.shiftHandovers || [])],
      logs: [handoverLog, ...(state.logs || [])]
    });

    setOutputCrates('');
    setLoosePiecesInput('');
    setScrapPcs('0');
    setScrapKg('0');
    setOperatorName(handoverData.relievedByOperator);
    if (handoverData.helpers && handoverData.helpers.length > 0) setAssignedHelpers(handoverData.helpers);
    setShift(handoverData.nextShift as 'DAY' | 'NIGHT');
    setIsShiftHandoverModalOpen(false);
    showToast('success', `✅ Shift Handover Complete! ${batch.worker} -> ${handoverData.relievedByOperator} (${handoverData.sliceProducedQty} Formed Crates locked).`);
  };


  const handleConfirmCrew = (operator: string, helpers: string[]) => {
    setOperatorName(operator);
    setAssignedHelpers(helpers);
    setIsCrewModalOpen(false);

    // Auto-register crew on the fly if any name is new
    const { floorWorkers: registeredWorkers, deptWorkers: registeredDepts } = autoRegisterCrew(
      state,
      operator,
      helpers,
      'Forming',
      selectedMachine,
      shift
    );

    let updatedJobs = state.jobs;
    let crewLog: LogEntry | null = null;

    if (activeBatchObj) {
      const { job, batch } = activeBatchObj;
      updatedJobs = state.jobs.map((j) => {
        if (j.id !== job.id) return j;
        return {
          ...j,
          runningBatches: (j.runningBatches || []).map((b) => {
            if (b.batchId !== batch.batchId) return b;
            return {
              ...b,
              worker: operator.trim().toUpperCase(),
              helpers: helpers,
              helperCount: helpers.length
            };
          })
        };
      });

      crewLog = {
        jobId: job.id,
        product: job.product,
        stage: 'Forming',
        machine: selectedMachine,
        shift: batch.shift,
        action: `👥 Station Crew Assigned: Operator [${operator}] with ${helpers.length} Helpers (${helpers.join(', ')}) on ${selectedMachine} for Batch [${batch.batchId}]`,
        worker: operator,
        user: 'form_supervisor',
        rawDate: new Date().toISOString().split('T')[0],
        timestamp: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })
      };
    }

    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const finalWorkers = registeredWorkers.map((w) => {
      if (w.name.toUpperCase() === operator.trim().toUpperCase()) {
        return {
          ...w,
          assignedMachine: selectedMachine,
          isPresent: true,
          status: 'PRODUCING' as const,
          inTime: w.inTime || nowTime
        };
      }
      if (helpers.some((h) => h.toUpperCase() === w.name.toUpperCase())) {
        return {
          ...w,
          assignedMachine: selectedMachine,
          pairedWithOperator: operator.trim().toUpperCase(),
          isPresent: true,
          status: 'PRODUCING' as const,
          inTime: w.inTime || nowTime
        };
      }
      // Unpair previously assigned helpers for this machine or operator
      if (w.role === 'HELPER' && (w.assignedMachine === selectedMachine || w.pairedWithOperator === operator.trim().toUpperCase())) {
        return {
          ...w,
          assignedMachine: undefined,
          pairedWithOperator: undefined,
          status: undefined
        };
      }
      return w;
    });

    onSaveState({
      ...state,
      jobs: updatedJobs,
      floorWorkers: finalWorkers,
      deptWorkers: registeredDepts,
      logs: crewLog ? [crewLog, ...(state.logs || [])] : (state.logs || [])
    });
    showToast('success', `✅ Crew assigned on ${selectedMachine}!`);
    setIsCrewModalOpen(false);
  };

  const handleResume = () => {
    if (!activeBatchObj) {
      showToast('error', '⚠️ Select an active or held batch to resume!');
      return;
    }
    const { job, batch } = activeBatchObj;
    if (batch.status === 'Running') {
      showToast('error', `ℹ️ Job [${job.id}] is already running on ${selectedMachine}.`);
      return;
    }

    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const nowIso = new Date().toISOString();

    const updatedJobs = jobs.map((j) => {
      if (j.id !== job.id) return j;
      return {
        ...j,
        runningBatches: (j.runningBatches || []).map((b) => {
          if (b.batchId !== batch.batchId) return b;
          return { ...b, status: 'Running', endTime: undefined, holdReason: undefined };
        })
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
      jobId: job.id,
      product: job.product,
      stage: 'Forming',
      machine: selectedMachine,
      shift: batch.shift,
      action: `▶️ Forming Run Resumed to RUNNING | Worker: ${batch.worker}`,
      worker: batch.worker,
      user: 'form_user',
      startTime: nowTime,
      rawDate: new Date().toISOString().split('T')[0],
      timestamp: new Date().toLocaleString()
    };

    onSaveState({
      ...state,
      jobs: updatedJobs,
      maintenanceIncidents: updatedIncidents,
      machineReadyAlerts: updatedReadyAlerts,
      logs: [...state.logs, newLog]
    });

    showToast('success', `▶️ Job [${job.id}] resumed to RUNNING on ${selectedMachine}!`);
  };

  const handleFinish = () => {
    if (!activeBatchObj) {
      showToast('error', '⚠️ Select an active forming batch to finish!');
      return;
    }
    const cratesDone = parseFloat(outputCrates) || 0;
    const looseDone = parseInt(loosePiecesInput, 10) || 0;
    const scrapPcsVal = parseInt(scrapPcs, 10) || 0;

    if (cratesDone <= 0 && looseDone <= 0) {
      showToast('error', '⚠️ Cannot finish run: Please enter Actual Formed Crates or Loose Pieces produced!');
      return;
    }

    const { job, batch } = activeBatchObj;

    const inputCrates = batch.issuedQty || 0;
    const totalInputPieces = batch.inputPieces || (inputCrates * standardCutPcs);
    const currentOutputPieces = Math.round(cratesDone * effectiveFormPcs) + looseDone;
    const prevProducedPieces = batch.producedPieces || 0;
    const prevProducedCrates = batch.producedQty || 0;
    const cumulativeOutputPieces = prevProducedPieces + currentOutputPieces;
    const cumulativeOutputCrates = prevProducedCrates + cratesDone;

    // Strict piece-count mass-balance validation: OK pieces + Scrap pieces cannot exceed input pieces by more than 100 pieces
    const prevScrapPieces = batch.scrapPcs || 0;
    const cumulativeScrapPieces = prevScrapPieces + scrapPcsVal;
    const totalConsumedPieces = cumulativeOutputPieces + cumulativeScrapPieces;

    if (totalConsumedPieces > totalInputPieces + 100) {
      showToast(
        'error',
        `❌ Submission Blocked: Total output (${cumulativeOutputPieces.toLocaleString()} OK + ${cumulativeScrapPieces.toLocaleString()} Scrap = ${totalConsumedPieces.toLocaleString()}) exceeds cutting input (${totalInputPieces.toLocaleString()} Pcs)!`
      );
      return;
    }

    // Smart Auto-Calculation of unused cutting crates:
    // Any remaining pieces that correspond to complete cutting crates are returned to stock
    const unusedPieces = Math.max(0, totalInputPieces - cumulativeOutputPieces);
    const unusedCrates = Math.max(0, Math.floor(unusedPieces / standardCutPcs));

    let finalInputCrates = inputCrates;
    let finalInputPieces = totalInputPieces;
    let remAddUnissue = unusedCrates;

    // Target source lot for precise trace
    const targetSourceLotId = batch.sourceLotId || batch.parentBatchId;

    const updatedJobs = jobs.map((j) => {
      if (j.id !== job.id) return j;
      const updatedBatches = (j.runningBatches || [])
        .map((b) => {
          if (b.batchId === batch.batchId) {
            // Deduct returned crates from this batch's final issued inputs
            finalInputCrates = Math.max(0, inputCrates - unusedCrates);
            finalInputPieces = Math.max(0, totalInputPieces - (unusedCrates * standardCutPcs));
            return {
              ...b,
              issuedQty: finalInputCrates,
              inputPieces: finalInputPieces
            };
          }
          if ((b.stage === 'Cutting' || b.machine?.startsWith('Cutting')) && remAddUnissue > 0) {
            if (b.slices && b.slices.length > 0) {
              let restoredFromBatch = 0;
              const targetSliceIds = targetSourceLotId ? targetSourceLotId.split(',').map(s => s.trim()).filter(Boolean) : [];
              
              // Pass 1: Restore to specific matching source slice first
              let updatedSlices = b.slices.map(slice => {
                if (remAddUnissue > 0 && targetSliceIds.length > 0 && targetSliceIds.includes(slice.sliceId)) {
                  const sliceConsumed = slice.consumedQty || 0;
                  const restore = Math.min(sliceConsumed, remAddUnissue);
                  if (restore > 0) {
                    remAddUnissue -= restore;
                    restoredFromBatch += restore;
                    return { ...slice, consumedQty: Math.max(0, sliceConsumed - restore) };
                  }
                }
                return slice;
              });

              // Pass 2: Restore across slices in reverse order (LIFO) if remaining
              if (remAddUnissue > 0) {
                updatedSlices = [...updatedSlices].reverse().map(slice => {
                  if (remAddUnissue > 0) {
                    const sliceConsumed = slice.consumedQty || 0;
                    const restore = Math.min(sliceConsumed, remAddUnissue);
                    if (restore > 0) {
                      remAddUnissue -= restore;
                      restoredFromBatch += restore;
                      return { ...slice, consumedQty: Math.max(0, sliceConsumed - restore) };
                    }
                  }
                  return slice;
                }).reverse();
              }

              // Pass 3: Restore batch-level untracked quantity
              let restoredFromBatchLevel = 0;
              if (remAddUnissue > 0) {
                const totalSlicesConsumed = updatedSlices.reduce((sum, s) => sum + (s.consumedQty || 0), 0);
                const untrackedConsumed = Math.max(0, (b.consumedQty || 0) - totalSlicesConsumed);
                if (untrackedConsumed > 0) {
                  const restore = Math.min(untrackedConsumed, remAddUnissue);
                  remAddUnissue -= restore;
                  restoredFromBatchLevel += restore;
                }
              }

              if (restoredFromBatch > 0 || restoredFromBatchLevel > 0) {
                return {
                  ...b,
                  consumedQty: Math.max(0, (b.consumedQty || 0) - restoredFromBatch - restoredFromBatchLevel),
                  slices: updatedSlices
                };
              }
            } else {
              const consumedP = b.consumedQty || 0;
              const restore = Math.min(consumedP, remAddUnissue);
              if (restore > 0) {
                remAddUnissue -= restore;
                return { ...b, consumedQty: Math.max(0, consumedP - restore) };
              }
            }
          }
          return b;
        });

      const nextCutCrates = (j.availableCuttingCrates || 0) + unusedCrates;
      const jobMetrics = getJobCuttingMetrics(j);
      const limitCrates = jobMetrics.totalCutCrates || j.totalCutCrates || nextCutCrates;
      const cappedCutCrates = Math.min(nextCutCrates, limitCrates);

      // Exact operator rejection pieces
      const finalScrapPcs = scrapPcsVal;
      // Net OK Formed Pieces for this finish session (subtracting defect/scrap pieces)
      const totalFormedPcs = Math.max(0, Math.round(cratesDone * effectiveFormPcs) + looseDone - finalScrapPcs);
      // Balance remaining flat blanks that were not formed or rejected (Auto-Adjustment)
      const adjustmentPcs = finalInputPieces - totalConsumedPieces;

      const hasOtherFormingOrCuttingRunning = updatedBatches.some(
        (b) =>
          b.batchId !== batch.batchId &&
          (b.stage === 'Forming' || b.stage === 'Cutting' || b.machine?.startsWith('Forming') || b.machine?.startsWith('Cutting')) &&
          (b.status === 'Running' || b.status === 'Held')
      );
      const isAllFormingComplete = cappedCutCrates <= 0 && !hasOtherFormingOrCuttingRunning && (j.availableRolls || 0) <= 0;
      const preserveDownstreamStage = j.stage === 'Packing' || j.stage === 'Dispatched';

      return {
        ...j,
        pcsPerCrateForming: effectiveFormPcs,
        availableCuttingCrates: cappedCutCrates,
        availableFormingCrates: (j.availableFormingCrates || 0) + cratesDone,
        isReadyForQcInspection: true,
        stage: preserveDownstreamStage ? j.stage : (isAllFormingComplete ? 'QC' : 'Forming'),
        totalFormedPieces: (j.totalFormedPieces || 0) + totalFormedPcs,
        formingLoosePcs: (j.formingLoosePcs || 0) + looseDone,
        formingScrapPcs: (j.formingScrapPcs || 0) + finalScrapPcs,
        formingRejectedPcs: (j.formingRejectedPcs || 0) + finalScrapPcs,
        formingAdjustmentPcs: (j.formingAdjustmentPcs || 0) + adjustmentPcs,
        runningBatches: updatedBatches.map((b) => {
          if (b.batchId !== batch.batchId) return b;
          const finalSlices = [...(b.slices || [])];
          finalSlices.push({
            sliceId: `SLC-FORM-${Date.now()}-${finalSlices.length + 1}`,
            operator: b.worker,
            shift: b.shift || 'DAY',
            date: new Date().toISOString().split('T')[0],
            machine: selectedMachine,
            stage: 'Forming',
            startTime: finalSlices.length > 0 ? finalSlices[finalSlices.length - 1].handoverTime : b.startTime,
            handoverTime: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            producedQty: cratesDone,
            producedPieces: totalFormedPcs,
            scrapQty: finalScrapPcs,
            scrapPcs: finalScrapPcs,
            notes: finalSlices.length > 0 ? 'Incoming Shift Final Completion' : 'Single Shift Run Completion'
          });
          return {
            ...b,
            status: 'Completed',
            endTime: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            producedQty: (b.producedQty || 0) + cratesDone,
            pcsPerCrate: effectiveFormPcs,
            producedPieces: (b.producedPieces || 0) + totalFormedPcs,
            loosePieces: looseDone,
            scrapPcs: finalScrapPcs,
            formingAdjustmentPcs: adjustmentPcs,
            slices: finalSlices
          };
        })
      };
    });

    // Also restore wipLots if applicable
    let remWipUnissue = unusedCrates;
    const targetWipIds = targetSourceLotId ? targetSourceLotId.split(',').map(s => s.trim()).filter(Boolean) : [];
    const updatedWipLots = (state.wipLots || []).map(lot => {
      const isMatchingJob = lot.jobId === job.id || 
                            (job.parentJobId && lot.jobId === job.parentJobId) ||
                            (lot.jobId && lot.jobId.startsWith(job.id.split('-')[0]));

      if (isMatchingJob && lot.stage === 'Cutting' && remWipUnissue > 0) {
        const lotTimestamp = lot.id.split('-').slice(-2).join('-');
        
        const isTargetLot = targetWipIds.length === 0 || 
                            targetWipIds.some(targetId => {
                              const activeTimestamp = targetId.split('-').slice(-2).join('-');
                              return lot.id === targetId || 
                                     lot.id.replace('LOT-CUT', 'SLC-CUT') === targetId ||
                                     targetId.replace('SLC-CUT', 'LOT-CUT') === lot.id ||
                                     (lotTimestamp && activeTimestamp && lotTimestamp === activeTimestamp);
                            });

        if (isTargetLot) {
          const consumed = lot.consumedQty || 0;
          const restore = Math.min(consumed, remWipUnissue);
          if (restore > 0) {
            remWipUnissue -= restore;
            return {
              ...lot,
              consumedQty: Math.max(0, lot.consumedQty - restore),
              remainingQty: (lot.remainingQty || 0) + restore
            };
          }
        }
      }
      return lot;
    });

    const totalFormedPcs = Math.round(cratesDone * effectiveFormPcs) + looseDone;
    const finalScrapPcs = scrapPcsVal;
    const effectiveStopTime = showManualStopTimeOverride && logSheetStopTime.trim() ? logSheetStopTime.trim() : new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const stopTime = effectiveStopTime;

    let logAction = `⏹️ Finished Forming Batch ${batch.batchId} (${cratesDone} Crates = ${(totalFormedPcs ?? 0).toLocaleString()} 3D Pieces)`;
    if (unusedCrates > 0) {
      logAction += ` | Auto-Returned ${unusedCrates} Unused Cutting Crates back to Stock`;
    }
    logAction += ` | Defect/Scrap: ${finalScrapPcs.toLocaleString()} Pieces`;
    
    const adjustmentPcs = finalInputPieces - totalConsumedPieces;
    if (adjustmentPcs !== 0) {
      logAction += ` | Auto-Adjustment: ${adjustmentPcs > 0 ? '+' : ''}${adjustmentPcs.toLocaleString()} Pcs`;
    }

    const newLog = {
      jobId: job.id,
      product: job.product,
      stage: 'Forming',
      machine: selectedMachine,
      shift: batch.shift,
      action: logAction,
      worker: batch.worker,
      user: currentSupervisor,
      startTime: batch.startTime,
      endTime: stopTime,
      rawDate: new Date().toISOString().split('T')[0],
      timestamp: new Date().toLocaleString()
    };

    onSaveState({
      ...state,
      jobs: updatedJobs,
      wipLots: updatedWipLots,
      logs: [...state.logs, newLog]
    });

    let returnMsg = '';
    if (unusedCrates > 0) {
      returnMsg = ` | ↩️ ${unusedCrates} unused crates returned to Cutting Stock`;
    }
    showToast('success', `✅ Forming Run Finished! ${cratesDone} Crates (${totalFormedPcs.toLocaleString()} 3D Pcs) | Scrap: ${finalScrapPcs.toLocaleString()} Pcs${returnMsg}.`);
    
    setOutputCrates('');
    setLoosePiecesInput('0');
    setPcsPerCrateOverride('');
    setScrapPcs('0');
    setScrapKg('0');
    setLogSheetStopTime('');
    setShowManualTimeOverride(false);
    setShowManualStopTimeOverride(false);
    setSelectedActiveBatchId('');
  };

  const handleConfirmCancelRun = () => {
    if (!activeBatchObj) return;
    const { job, batch } = activeBatchObj;
    const cratesToReturn = batch.issuedQty || 0;
    const targetSourceLotId = batch.sourceLotId || batch.parentBatchId;
    let remCancelReturn = cratesToReturn;
    const updatedJobs = jobs.map((j) => {
      if (j.id !== job.id) return j;
      const updatedBatches = (j.runningBatches || [])
        .map((b) => {
          if (b.batchId === batch.batchId) {
            return {
              ...b,
              status: 'Cancelled',
              issuedQty: 0,
              inputCrates: 0,
              inputPieces: 0
            };
          }
          if ((b.stage === 'Cutting' || b.machine?.startsWith('Cutting')) && remCancelReturn > 0) {
            if (b.slices && b.slices.length > 0) {
              let restoredFromBatch = 0;
              const targetCancelSliceIds = targetSourceLotId ? targetSourceLotId.split(',').map(s => s.trim()).filter(Boolean) : [];
              // Pass 1: Target matching slice first
              let updatedSlices = b.slices.map(slice => {
                if (remCancelReturn > 0 && targetCancelSliceIds.length > 0 && targetCancelSliceIds.includes(slice.sliceId)) {
                  const sliceConsumed = slice.consumedQty || 0;
                  const restore = Math.min(sliceConsumed, remCancelReturn);
                  if (restore > 0) {
                    remCancelReturn -= restore;
                    restoredFromBatch += restore;
                    return { ...slice, consumedQty: sliceConsumed - restore };
                  }
                }
                return slice;
              });
              // Pass 2: Remaining fallback in reverse order
              if (remCancelReturn > 0) {
                updatedSlices = [...updatedSlices].reverse().map(slice => {
                  if (remCancelReturn > 0) {
                    const sliceConsumed = slice.consumedQty || 0;
                    const restore = Math.min(sliceConsumed, remCancelReturn);
                    if (restore > 0) {
                      remCancelReturn -= restore;
                      restoredFromBatch += restore;
                      return { ...slice, consumedQty: sliceConsumed - restore };
                    }
                  }
                  return slice;
                }).reverse();
              }
              
              // Pass 3: Target batch level direct/untracked consumption
              let restoredFromBatchLevel = 0;
              if (remCancelReturn > 0) {
                const totalSlicesConsumed = updatedSlices.reduce((sum, s) => sum + (s.consumedQty || 0), 0);
                const untrackedConsumed = Math.max(0, (b.consumedQty || 0) - totalSlicesConsumed);
                if (untrackedConsumed > 0 && (targetCancelSliceIds.length === 0 || targetCancelSliceIds.includes(b.batchId))) {
                  const restore = Math.min(untrackedConsumed, remCancelReturn);
                  remCancelReturn -= restore;
                  restoredFromBatchLevel += restore;
                }
              }

              if (restoredFromBatch > 0 || restoredFromBatchLevel > 0) {
                return { ...b, consumedQty: Math.max(0, (b.consumedQty || 0) - restoredFromBatch - restoredFromBatchLevel), slices: updatedSlices };
              }
            } else {
              const targetCancelBatchIds = targetSourceLotId ? targetSourceLotId.split(',').map(s => s.trim()).filter(Boolean) : [];
              if (targetCancelBatchIds.length === 0 || targetCancelBatchIds.includes(b.batchId) || remCancelReturn > 0) {
                const consumedP = b.consumedQty || 0;
                const restore = Math.min(consumedP, remCancelReturn);
                if (restore > 0) {
                  remCancelReturn -= restore;
                  return { ...b, consumedQty: consumedP - restore };
                }
              }
            }
          }
          return b;
        })
        .filter((b) => (b.issuedQty || 0) > 0 || (b.producedQty || 0) > 0 || (b.consumedQty || 0) > 0 || b.status === 'Cancelled' || b.status === 'Completed');
      const nextCutCrates = (j.availableCuttingCrates || 0) + cratesToReturn;
      const jobMetrics = getJobCuttingMetrics(j);
      const limitCrates = jobMetrics.totalCutCrates || j.totalCutCrates || nextCutCrates;
      const cappedCutCrates = Math.min(nextCutCrates, limitCrates);
      return {
        ...j,
        availableCuttingCrates: cappedCutCrates,
        runningBatches: updatedBatches
      };
    });

    // Also restore wipLots
    let remWipCancel = cratesToReturn;
    const targetWipCancelIds = targetSourceLotId ? targetSourceLotId.split(',').map(s => s.trim()).filter(Boolean) : [];
    const updatedWipLots = (state.wipLots || []).map(lot => {
      const isMatchingJob = lot.jobId === job.id || 
                            (job.parentJobId && lot.jobId === job.parentJobId) ||
                            (lot.jobId && lot.jobId.startsWith(job.id.split('-')[0]));

      if (isMatchingJob && lot.stage === 'Cutting' && remWipCancel > 0) {
        const lotTimestamp = lot.id.split('-').slice(-2).join('-');
        
        const isTargetLot = targetWipCancelIds.length === 0 || 
                            targetWipCancelIds.some(targetId => {
                              const activeTimestamp = targetId.split('-').slice(-2).join('-');
                              return lot.id === targetId || 
                                     lot.id.replace('LOT-CUT', 'SLC-CUT') === targetId ||
                                     targetId.replace('SLC-CUT', 'LOT-CUT') === lot.id ||
                                     (lotTimestamp && activeTimestamp && lotTimestamp === activeTimestamp);
                            });

        if (isTargetLot) {
          const consumed = lot.consumedQty || 0;
          const restore = Math.min(consumed, remWipCancel);
          if (restore > 0) {
            remWipCancel -= restore;
            return {
              ...lot,
              consumedQty: Math.max(0, lot.consumedQty - restore),
              remainingQty: (lot.remainingQty || 0) + restore
            };
          }
        }
      }
      return lot;
    });

    const newLog = {
      jobId: job.id,
      product: job.product,
      stage: 'Forming Cancelled',
      machine: selectedMachine,
      shift: batch.shift,
      action: `❌ Forming Run Cancelled: Batch ${batch.batchId} deleted, ${cratesToReturn} cut crates returned to ${batch.sourceOperator ? `${batch.sourceOperator}'s Cutting Lot` : 'stock'}.`,
      worker: batch.worker,
      user: 'form_user',
      rawDate: new Date().toISOString().split('T')[0],
      timestamp: new Date().toLocaleString()
    };

    onSaveState({
      ...state,
      jobs: updatedJobs,
      wipLots: updatedWipLots,
      logs: [...state.logs, newLog]
    });

    setIsCancelConfirmOpen(false);
    setSelectedActiveBatchId('');
    showToast('success', '✅ Forming run cancelled and cut crates restored.');
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 shadow-xs mb-6 max-w-5xl mx-auto space-y-6">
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
          <div className="w-8 h-8 rounded-lg bg-indigo-100 text-indigo-700 flex items-center justify-center font-bold">
            <Cog className="w-5 h-5 animate-spin" />
          </div>
          <div>
            <h3 className="text-base font-extrabold text-[#1a365d] uppercase tracking-wide m-0">
              3. Forming Desk (Hydraulic Pressing & Shape Moulding)
            </h3>
            <p className="text-[11px] text-slate-500 m-0">
              Machine Floor Station Grid, Cut Piece Moulding & Forming Runs
            </p>
          </div>
        </div>
      </div>

      {toastBanner && (
        <div className={`px-4 py-3 rounded-xl text-xs font-extrabold flex items-center justify-between shadow-sm border ${
          toastBanner.type === 'error'
            ? 'bg-rose-50 border-rose-300 text-rose-800'
            : 'bg-emerald-50 border-emerald-300 text-emerald-800'
        }`}>
          <span>{toastBanner.text}</span>
          <button type="button" onClick={() => setToastBanner(null)} className="underline text-[11px] cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {/* ========================================================================= */}
      {/* VISUAL WORKSTATION FLOOR SELECTOR */}
      {/* ========================================================================= */}
      <div>
        <div className="flex items-center justify-between mb-2.5">
          <label className="text-xs font-extrabold text-slate-800 uppercase tracking-wide flex items-center gap-1.5">
            <Cog className="w-4 h-4 text-indigo-600" />
            Select Forming Machine:
          </label>
          <span className="text-[11px] font-bold text-slate-500">
            Click any machine card to operate its template
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {(state.machinesMaster?.['Forming'] || ['Forming-1', 'Forming-2', 'Forming-3', 'Forming-4', 'Forming-5', 'Forming-6', 'Forming-7']).map((mName) => {
            let mActiveBatch: { job: Job; batch: RunningBatch } | undefined;
            for (const j of jobs) {
              if (j.runningBatches) {
                const b = j.runningBatches.find(
                  (x) => x.machine === mName && (x.status === 'Running' || x.status === 'Held')
                );
                if (b) {
                  mActiveBatch = { job: j, batch: b };
                  break;
                }
              }
            }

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
                  <Wrench className="w-2.5 h-2.5" /> REPAIRING ({activeInc.technicianName || 'Tech'})
                </span>
              );
            } else if (isOpenDown || mActiveBatch?.batch.status === 'Held') {
              statusBadge = (
                <span className="text-[10px] font-extrabold text-red-800 bg-red-100 border border-red-300 px-2 py-0.5 rounded-md flex items-center gap-1 animate-pulse">
                  <Pause className="w-2.5 h-2.5 fill-red-600" /> DOWN
                </span>
              );
            } else if (mActiveBatch?.batch.status === 'Running') {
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
                className={`text-left p-3.5 rounded-xl border transition-all cursor-pointer relative flex flex-col justify-between ${
                  isSelected
                    ? isUnderRepair
                      ? 'border-amber-500 bg-amber-50/70 ring-2 ring-amber-400/40 shadow-sm'
                      : isOpenDown
                      ? 'border-red-500 bg-red-50/70 ring-2 ring-red-400/40 shadow-sm'
                      : 'border-indigo-600 bg-indigo-50/70 ring-2 ring-indigo-500/40 shadow-sm'
                    : isUnderRepair
                    ? 'border-amber-300 bg-amber-50/40 hover:bg-amber-50'
                    : isOpenDown
                    ? 'border-red-300 bg-red-50/40 hover:bg-red-50'
                    : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between mb-2">
                  <span className={`font-extrabold text-sm ${isSelected ? 'text-indigo-900' : 'text-slate-800'}`}>
                    {mName}
                  </span>
                  {statusBadge}
                </div>

                {isUnderRepair && (
                  <div className="mb-2 p-1.5 bg-amber-100/90 border border-amber-300 rounded text-[11px] text-amber-950 font-bold">
                    👨‍🔧 Working: {activeInc?.technicianName}
                  </div>
                )}

                {isOpenDown && !isUnderRepair && (
                  <div className="mb-2 p-1.5 bg-red-100/90 border border-red-300 rounded text-[11px] text-red-950 font-bold">
                    ⚠️ {activeInc?.reason || 'Machine Down'}
                  </div>
                )}

                {mActiveBatch ? (
                  <div className="space-y-0.5 text-xs">
                    <div className="font-extrabold text-blue-950 truncate">{mActiveBatch.job.id}</div>
                    <div className="text-slate-600 font-semibold truncate">{mActiveBatch.job.product}</div>
                    <div className="text-indigo-700 font-bold">
                      {mActiveBatch.batch.issuedQty} Crates Issued | Op: {mActiveBatch.batch.worker}
                    </div>
                  </div>
                ) : !isUnderRepair && !isOpenDown ? (
                  <div className="text-xs text-slate-400 italic py-1">Ready for next forming batch</div>
                ) : null}

                {isSelected && (
                  <div className="mt-2 pt-1 border-t border-indigo-200/80 flex items-center justify-between text-[10px] font-extrabold text-indigo-700">
                    <span>Active Screen</span>
                    <Check className="w-3.5 h-3.5 text-indigo-700" />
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
        onResume={handleResume}
      />

      {/* ======================================================== */}
      {/* ACTIVE BATCH CONTROLS FOR SELECTED MACHINE */}
      {/* ======================================================== */}
      <div className="border-t border-slate-200 pt-4">
        <div className="flex items-center justify-between mb-3">
          <h4 className="text-xs font-extrabold text-slate-800 uppercase tracking-wide flex items-center gap-1.5 m-0">
            <Layers className="w-4 h-4 text-indigo-600" />
            Active Workstation Status: [{selectedMachine}]
          </h4>
          {activeBatchObj && (
            <span
              className={`text-[11px] font-extrabold px-3 py-1 rounded-full flex items-center gap-1 ${
                activeBatchObj.batch.status === 'Held'
                  ? 'bg-orange-100 text-orange-800 border border-orange-300'
                  : 'bg-emerald-100 text-emerald-800 border border-emerald-300 animate-pulse'
              }`}
            >
              {activeBatchObj.batch.status === 'Held' ? (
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

        {activeBatches.length > 0 && activeBatchObj ? (
          <div className="space-y-4">
            {activeBatches.length > 1 && (
              <select
                value={selectedActiveBatchId || activeBatchObj?.batch.batchId}
                onChange={(e) => setSelectedActiveBatchId(e.target.value)}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800 outline-none"
              >
                {activeBatches.map(({ job, batch }) => (
                  <option key={batch.batchId} value={batch.batchId}>
                    {job.id} [{job.product}] (Batch {batch.batchId}) - {batch.status.toUpperCase()}
                  </option>
                ))}
              </select>
            )}

            <div className="p-4 bg-gradient-to-br from-slate-50 to-indigo-50/40 border border-slate-200 rounded-xl space-y-2.5 text-xs shadow-2xs">
              <div className="flex items-center justify-between border-b border-slate-200/80 pb-2 flex-wrap gap-2">
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">Active Job:</span>
                  <span className="font-extrabold text-sm text-blue-950">
                    {activeBatchObj.job.id} — <span className="text-slate-800">{activeBatchObj.job.product}</span>
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">Paper Brand:</span>
                  <span className="font-bold text-slate-800">{activeBatchObj.job.paperBrand || 'ITC'}</span>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-slate-700 bg-white/80 p-2.5 rounded-lg border border-slate-200">
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">Operator:</span>
                  <b>{activeBatchObj.batch.worker}</b> ({activeBatchObj.batch.shift || 'DAY'})
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">Start Time:</span>
                  <b>{activeBatchObj.batch.startTime || '-'}</b>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">Issued In Batch:</span>
                  <b className="text-indigo-700">{activeBatchObj.batch.issuedQty} Crates</b>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">Batch Status:</span>
                  <b
                    className={
                      activeBatchObj.batch.status === 'Held' ? 'text-orange-700' : 'text-emerald-700'
                    }
                  >
                    {activeBatchObj.batch.status.toUpperCase()}
                  </b>
                </div>
              </div>

              {activeBatchObj.batch.holdReason && (
                <div className="text-orange-800 font-bold bg-orange-100 border border-orange-300 p-2 rounded-lg flex items-center gap-2">
                  <Pause className="w-4 h-4 text-orange-700 shrink-0" />
                  <span>Hold Reason: {activeBatchObj.batch.holdReason}</span>
                </div>
              )}

              {/* Slices History Banner */}
              {activeBatchObj.batch.slices && activeBatchObj.batch.slices.length > 0 && (
                <div className="bg-blue-50/90 border border-blue-200 p-2.5 rounded-lg flex items-center justify-between flex-wrap gap-2 text-xs">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-black text-blue-950 uppercase text-[10px]">
                      Prior Shift Slices ({activeBatchObj.batch.slices.length}):
                    </span>
                    {activeBatchObj.batch.slices.map((sl, sIdx) => (
                      <span key={sIdx} className="bg-white px-2 py-0.5 rounded border border-blue-200 text-[11px] font-bold text-blue-900">
                        {sl.operator} ({sl.producedQty} Crates)
                      </span>
                    ))}
                    <span className="text-slate-400">➔</span>
                    <span className="bg-emerald-100 text-emerald-900 px-2 py-0.5 rounded font-extrabold text-[11px] border border-emerald-300">
                      Active: {activeBatchObj.batch.worker}
                    </span>
                  </div>
                  <span className="text-[10px] text-blue-700 font-bold bg-blue-100 px-2 py-0.5 rounded">
                    Continuous Mid-Batch Handover Active
                  </span>
                </div>
              )}

            </div>

            {/* Crate Capacity & 3D Expansion Banner */}
            <div className="bg-amber-50/90 border border-amber-200 p-3.5 rounded-xl space-y-2.5">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-1.5 text-xs font-black text-amber-950">
                  <Box className="w-4 h-4 text-amber-700" />
                  <span>Crate Packing Standard ({activeBatchObj.job.product}):</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-bold text-slate-600">Standard Pcs/Crate:</span>
                  <input
                    type="number"
                    value={pcsPerCrateOverride !== '' ? pcsPerCrateOverride : standardFormPcs}
                    onChange={(e) => handlePcsPerCrateChange(e.target.value)}
                    className="w-24 px-2 py-1 bg-white border border-amber-300 rounded text-xs font-black text-slate-800 outline-none text-right"
                    title="Job-level override: Change pieces per crate for this forming job"
                  />
                  <span className="text-[10px] text-amber-900 font-extrabold bg-amber-200/80 px-2 py-0.5 rounded">
                    3D Formed Pcs
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-between text-[11px] text-amber-900 bg-amber-100/60 p-2 rounded-lg border border-amber-200/80 flex-wrap gap-2">
                <span>
                  📐 <b>3D Volume Expansion:</b> 1 Cut Crate ({(standardCutPcs ?? 0).toLocaleString()} net flat) expands to ≈ <b>{expansionRatio} Formed Crates</b> ({(effectiveFormPcs ?? 0).toLocaleString()} 3D pcs/crate).
                </span>
                <div className="flex items-center gap-2 flex-wrap">
                  {activeJobMetrics.hasRejectionDeduction && (
                    <span className="text-[10px] font-black bg-rose-100 text-rose-800 px-2 py-0.5 rounded border border-rose-300">
                      ✂️ -{(activeJobMetrics.cuttingRejectedPcs ?? 0).toLocaleString()} Cutting Minor Rejection Deducted
                    </span>
                  )}
                  <span className="font-bold text-slate-700">
                    Input Issued: <b>{activeBatchObj.batch.issuedQty || 0} Cut Crates</b> (≈ {(activeBatchObj.batch.inputPieces || ((activeBatchObj.batch.issuedQty || 0) * standardCutPcs) || 0).toLocaleString()} Net Flat Blanks @ {(standardCutPcs ?? 0).toLocaleString()} pcs/crate)
                  </span>
                </div>
              </div>

              {/* Live pieces calculation preview & Dynamic Packing Audit Check */}
              {activeBatchObj && (
                (() => {
                  const inputCrates = activeBatchObj.batch.issuedQty || 0;
                  const totalInputPieces = activeBatchObj.batch.inputPieces || (inputCrates * standardCutPcs);
                  const enterCrates = parseFloat(outputCrates) || 0;
                  const enterLoose = parseInt(loosePiecesInput, 10) || 0;
                  const enterScrap = parseInt(scrapPcs, 10) || 0;
                  const prevPcs = activeBatchObj.batch.producedPieces || 0;
                  const currentOutPcs = Math.round(enterCrates * effectiveFormPcs) + enterLoose;
                  const cumulativeOutPcs = prevPcs + currentOutPcs;
                  const isAuditExceeded = cumulativeOutPcs > totalInputPieces;
                  const isScrapExceeded = (cumulativeOutPcs + enterScrap) > totalInputPieces;

                  return (
                    <div className="space-y-2">
                      <div className="bg-white/95 border border-amber-300 px-3 py-2.5 rounded-lg flex items-center justify-between flex-wrap gap-2 text-xs">
                        <div className="font-bold text-slate-700">
                          Conversion Formula: <span className="text-emerald-700 font-black">{enterCrates} Crates</span> × {(effectiveFormPcs ?? 0).toLocaleString()} Pcs/Crate
                          {enterLoose > 0 && <span> + {enterLoose} Loose</span>}
                        </div>
                        <div className="text-amber-950 font-black bg-amber-100 px-2.5 py-1 rounded-md text-xs border border-amber-300">
                          Claimed: {(cumulativeOutPcs ?? 0).toLocaleString()} / Issued: {(totalInputPieces ?? 0).toLocaleString()} Net Blanks
                        </div>
                      </div>

                      {/* Dynamic Audit Status Pill */}
                      {isAuditExceeded ? (
                        <div className="bg-rose-100 border-2 border-rose-500 text-rose-950 px-3 py-2 rounded-lg text-xs font-bold flex items-center justify-between animate-pulse">
                          <span className="flex items-center gap-1.5">
                            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                            <span>🚨 AUDIT MISMATCH: Output ({(cumulativeOutPcs ?? 0).toLocaleString()} pcs) exceeds Input ({(totalInputPieces ?? 0).toLocaleString()} pcs) by {(cumulativeOutPcs - totalInputPieces).toLocaleString()} pcs!</span>
                          </span>
                          <span className="bg-rose-600 text-white text-[10px] font-black px-2 py-0.5 rounded uppercase">
                            Submission Blocked
                          </span>
                        </div>
                      ) : isScrapExceeded ? (
                        <div className="bg-rose-100 border-2 border-rose-500 text-rose-950 px-3 py-2 rounded-lg text-xs font-bold flex items-center justify-between">
                          <span className="flex items-center gap-1.5">
                            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                            <span>🚨 AUDIT MISMATCH: Good Pcs + Defect Pcs ({((cumulativeOutPcs + enterScrap) || 0).toLocaleString()} pcs) exceeds Input ({(totalInputPieces ?? 0).toLocaleString()} pcs)!</span>
                          </span>
                          <span className="bg-rose-600 text-white text-[10px] font-black px-2 py-0.5 rounded uppercase">
                            Submission Blocked
                          </span>
                        </div>
                      ) : (enterCrates > 0 || prevPcs > 0) ? (
                        <div className="space-y-2">
                          <div className="bg-emerald-50 border border-emerald-300 text-emerald-950 px-3 py-1.5 rounded-lg text-xs font-bold flex items-center justify-between">
                            <span className="flex items-center gap-1.5">
                              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                              <span>✅ AUDIT VERIFIED: Output quantity is strictly within issued {inputCrates} Cut Crates envelope.</span>
                            </span>
                            <span className="text-[11px] text-emerald-800 font-mono">
                              Yield: {((cumulativeOutPcs / (totalInputPieces || 1)) * 100).toFixed(1)}%
                            </span>
                          </div>

                          {totalInputPieces > cumulativeOutPcs && (
                            <div className="bg-amber-50 border border-amber-300 text-amber-950 px-3 py-2 rounded-lg text-xs font-bold flex items-center justify-between animate-fade-in">
                              <span className="flex items-center gap-1.5">
                                <span className="text-amber-600 text-sm">📉</span>
                                <span>ZERO-TOLERANCE REJECTION: <b>{(totalInputPieces - cumulativeOutPcs).toLocaleString()} Pcs</b> will be automatically logged as scrap.</span>
                              </span>
                              <span className="text-[9px] font-black uppercase text-amber-700 bg-amber-100 px-2 py-0.5 rounded border border-amber-200">
                                Auto-Calculated
                              </span>
                            </div>
                          )}
                        </div>
                      ) : null}
                    </div>
                  );
                })()
              )}
            </div>

            {/* Shift Handover Guidance Notice if batch was relieved */}
            {activeBatchObj?.batch && (activeBatchObj.batch.producedQty || 0) > 0 && (
              <div className="bg-blue-50 border border-blue-200 p-3.5 rounded-xl space-y-1.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-black text-blue-950 flex items-center gap-1.5">
                    <RotateCcw className="w-4 h-4 text-blue-600" />
                    <span>Active Shift Handover on this Continuous Batch</span>
                  </span>
                  <span className="text-[10px] font-extrabold bg-blue-600 text-white px-2 py-0.5 rounded">
                    Prior Output Locked: {activeBatchObj.batch.producedQty} Crates
                  </span>
                </div>
                <p className="text-blue-900 text-[11px] m-0 leading-relaxed">
                  👉 <b>Enter ONLY the new crates produced in YOUR current shift below.</b> Do not add the previous {activeBatchObj.batch.producedQty} crates. The system automatically calculates total batch output: <b>{activeBatchObj.batch.producedQty} + {parseFloat(outputCrates) || 0} = {((activeBatchObj.batch.producedQty || 0) + (parseFloat(outputCrates) || 0))} Crates</b>.
                </p>
              </div>
            )}

            {/* Target Crate Guidance based on Cutting Input Pieces */}
            {activeBatchObj?.batch && (
              <div className="bg-emerald-50 border border-emerald-200 p-3.5 rounded-xl flex items-center justify-between flex-wrap gap-2 text-xs">
                <div className="flex items-center gap-2 text-emerald-950">
                  <span className="text-base">🎯</span>
                  <div>
                    <b>Target Crate Guidance:</b> Cutting Input = <span className="font-mono font-bold">{(activeBatchObj.batch.inputPieces || (activeBatchObj.batch.issuedQty * standardCutPcs)).toLocaleString()} Pcs</span> @ <span className="font-mono font-bold">{effectiveFormPcs.toLocaleString()} Pcs/Crate</span>.
                    <br />
                    Ideal Expected Total Output: <b className="text-emerald-700 font-mono text-sm">{((activeBatchObj.batch.inputPieces || (activeBatchObj.batch.issuedQty * standardCutPcs)) / effectiveFormPcs).toFixed(2)} Crates</b>.
                  </div>
                </div>
                <div className="bg-white px-3 py-1.5 rounded-lg border border-emerald-300 font-mono text-emerald-900 font-bold text-xs shadow-2xs">
                  Produced So Far: {(activeBatchObj.batch.producedQty || 0).toLocaleString()} Crates
                </div>
              </div>
            )}

            {/* Output and scrap entries */}
            <div className="bg-slate-50 border border-slate-200 p-3.5 rounded-xl space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-bold text-emerald-800 uppercase mb-1">
                    Passed Formed Crates Output (Current Shift):
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={outputCrates}
                    onChange={(e) => setOutputCrates(e.target.value)}
                    placeholder="e.g. 5 or 0.5 Crates"
                    className="w-full px-3 py-2 bg-white border border-emerald-300 rounded-lg text-xs font-bold text-slate-800 outline-none"
                  />
                  <span className="text-[10px] text-slate-500 mt-0.5 block">
                    Decimals allowed (e.g. 0.5, 1.5)
                  </span>
                </div>
                <div>
                  <label className="block text-xs font-bold text-amber-800 uppercase mb-1">
                    Loose Pieces:
                  </label>
                  <input
                    type="number"
                    value={loosePiecesInput}
                    onChange={(e) => setLoosePiecesInput(e.target.value)}
                    placeholder="0"
                    className="w-full px-3 py-2 bg-white border border-amber-300 rounded-lg text-xs font-bold text-slate-800 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-rose-800 uppercase mb-1">
                    Defective Pieces (PCS):
                  </label>
                  <input
                    type="number"
                    value={scrapPcs}
                    onChange={(e) => {
                      const val = e.target.value;
                      setScrapPcs(val);
                      const pVal = parseInt(val, 10) || 0;
                      if (activeBatchObj?.job) {
                        const pcsPerKg = DEFAULT_PCS_PER_KG_MAP[activeBatchObj.job.product] || 450;
                        setScrapKg(String(Number((pVal / pcsPerKg).toFixed(3))));
                      }
                    }}
                    placeholder="e.g. 45 Pcs"
                    className="w-full px-3 py-2 bg-rose-50/50 border border-rose-300 rounded-lg text-xs font-extrabold text-rose-900 outline-none focus:border-rose-500 focus:ring-1 focus:ring-rose-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-rose-800 uppercase mb-1">
                    Defective Scrap (KG):
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={scrapKg}
                    onChange={(e) => {
                      const val = e.target.value;
                      setScrapKg(val);
                      const kgVal = parseFloat(val) || 0;
                      if (activeBatchObj?.job) {
                        const pcsPerKg = DEFAULT_PCS_PER_KG_MAP[activeBatchObj.job.product] || 450;
                        setScrapPcs(String(Math.round(kgVal * pcsPerKg)));
                      }
                    }}
                    placeholder="e.g. 1.5 KG"
                    className="w-full px-3 py-2 bg-rose-50/50 border border-rose-300 rounded-lg text-xs font-extrabold text-rose-900 outline-none focus:border-rose-500 focus:ring-1 focus:ring-rose-500"
                  />
                </div>
              </div>

              {/* Optional: Log Sheet Completion Stop Time */}
              <div className="bg-amber-50/50 border border-amber-200/60 rounded-xl p-2.5 text-xs space-y-2">
                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={showManualStopTimeOverride}
                    onChange={(e) => setShowManualStopTimeOverride(e.target.checked)}
                    className="w-3.5 h-3.5 text-amber-600 focus:ring-amber-500 border-slate-300 rounded cursor-pointer"
                  />
                  <span className="text-[11px] font-extrabold text-amber-950 flex items-center gap-1.5">
                    <span>📋</span>
                    <span>लॉग शीट से वास्तविक समाप्ति समय भरें (Backdated Stop Time Mode)</span>
                  </span>
                </label>

                {showManualStopTimeOverride && (
                  <div className="flex items-center justify-between flex-wrap gap-2 pt-2 border-t border-amber-200/50">
                    <div className="text-[10px] text-amber-800 font-bold">
                      Enter Stop Time (e.g. 01:15 PM):
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={logSheetStopTime}
                        onChange={(e) => setLogSheetStopTime(e.target.value)}
                        placeholder={`Current (${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})`}
                        className="px-2.5 py-1 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800 outline-none w-36 uppercase focus:border-amber-500"
                      />
                      {logSheetStopTime && (
                        <button
                          type="button"
                          onClick={() => setLogSheetStopTime('')}
                          className="text-[10px] text-slate-500 hover:text-slate-700 underline cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setForwardQtyInput('1');
                    setIsForwardModalOpen(true);
                  }}
                  className="py-2.5 bg-[#805ad5] hover:bg-[#6b46c1] text-white font-bold text-xs rounded-xl transition flex items-center justify-center gap-1 cursor-pointer shadow-xs"
                >
                  <Zap className="w-3.5 h-3.5" /> Forward Partial
                </button>
                <button
                  type="button"
                onClick={() => {
                  const cuttingBatches = (activeBatchObj.job.runningBatches || []).filter(
                    b => b.stage === 'Cutting' || b.machine?.startsWith('Cutting')
                  );
                  const localConsumedLots: string[] = [];
                  cuttingBatches.forEach(cb => {
                    if (cb.slices && cb.slices.length > 0) {
                      const slicesConsumedP = cb.slices.reduce((sum, s) => sum + (s.consumedQty || 0), 0);
                      cb.slices.forEach(slice => {
                        if ((slice.consumedQty || 0) > 0) {
                          localConsumedLots.push(slice.sliceId);
                        }
                      });
                      const untrackedConsumed = Math.max(0, (cb.consumedQty || 0) - slicesConsumedP);
                      if (untrackedConsumed > 0) {
                        localConsumedLots.push(cb.batchId);
                      }
                    } else {
                      if ((cb.consumedQty || 0) > 0) {
                        localConsumedLots.push(cb.batchId);
                      }
                    }
                  });

                  setUnissueTargetLotId('');
                  setUnissueQtyInput(String(activeBatchObj.batch.issuedQty || '1'));
                  setIsUnissueModalOpen(true);
                }}
                  className="py-2.5 bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs rounded-xl transition flex items-center justify-center gap-1 cursor-pointer shadow-xs"
                >
                  <Undo2 className="w-3.5 h-3.5" /> Issue Return
                </button>
                <button
                  type="button"
                  onClick={() => setIsShiftHandoverModalOpen(true)}
                  className="py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-xs rounded-xl transition flex items-center justify-center gap-1 cursor-pointer shadow-xs"
                  title="Handover machine to incoming shift operator without stopping the batch"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Shift Handover
                </button>
                <button
                  type="button"
                  onClick={() => onOpenHoldModal(selectedMachine)}
                  className="py-2.5 bg-orange-600 hover:bg-orange-700 text-white font-bold text-xs rounded-xl transition flex items-center justify-center gap-1 cursor-pointer shadow-xs"
                >
                  <Pause className="w-3.5 h-3.5" /> Call In-Charge / Report Hold
                </button>
                <button
                  type="button"
                  onClick={handleResume}
                  className="py-2.5 bg-[#319795] hover:bg-[#285e61] text-white font-bold text-xs rounded-xl transition flex items-center justify-center gap-1 cursor-pointer shadow-xs"
                >
                  <Play className="w-3.5 h-3.5" /> Resume
                </button>
                <button
                  type="button"
                  onClick={handleFinish}
                  className="py-2.5 bg-[#2f855a] hover:bg-[#276749] text-white font-bold text-xs rounded-xl transition flex items-center justify-center gap-1 cursor-pointer shadow-xs"
                >
                  <Square className="w-3.5 h-3.5" /> Finish Run
                </button>
                <button
                  type="button"
                  onClick={() => setIsCancelConfirmOpen(true)}
                  className="py-2.5 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-xl transition flex items-center justify-center gap-1 cursor-pointer shadow-xs"
                  title="Cancel active forming run and return cut crates"
                >
                  <XCircle className="w-3.5 h-3.5" /> Cancel Run
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-500 text-center">
            ⚪ Workstation [{selectedMachine}] is currently IDLE. Select cut crates below to start a run.
          </div>
        )}
      </div>

      {/* ======================================================== */}
      {/* START / ISSUE CUT CRATES TO WORKSTATION FORM */}
      {/* ======================================================== */}
      <div className="border-t border-slate-200 pt-4">
        <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
          <h4 className="text-xs font-extrabold text-slate-800 uppercase tracking-wide flex items-center gap-1.5 m-0">
            <Play className="w-4 h-4 text-indigo-600" />
            Start or Top-up Forming Run on [{selectedMachine}]:
          </h4>
          <span className="text-[11px] font-extrabold bg-indigo-50 text-indigo-800 border border-indigo-200 px-2.5 py-1 rounded-lg flex items-center gap-1.5">
            <span>🛡️ Supervisor on Duty:</span>
            <span className="font-mono text-indigo-950 font-black">{currentSupervisor}</span>
          </span>
        </div>

        <form onSubmit={handleStartOrTopup} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="flex flex-col gap-1.5">
              <label className="block text-xs font-bold text-purple-700 uppercase">
                Operator & Crew <span className="text-rose-600">*</span>:
              </label>
              <div className="flex items-center justify-between bg-white border border-purple-300 px-3 py-2 rounded-lg">
                <div className="flex flex-col">
                  <span className="font-bold text-slate-800">{operatorName || 'Select Operator'}</span>
                  <span className="text-[10px] text-slate-500 font-medium">
                    {assignedHelpers.length > 0 ? `${assignedHelpers.length} Helpers (${assignedHelpers.join(', ')})` : 'No Helpers Assigned'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setIsCrewModalOpen(true)}
                  className="bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold px-3 py-1.5 rounded transition cursor-pointer"
                >
                  Change Crew
                </button>
              </div>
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

            <div>
              <label className="block text-xs font-bold text-blue-700 uppercase mb-1">
                Filter Queue by Product:
              </label>
              <select
                value={filterProduct}
                onChange={(e) => setFilterProduct(e.target.value)}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800 outline-none"
              >
                <option value="">-- ALL PRODUCTS --</option>
                {(state.products && state.products.length > 0 ? state.products : PRODUCTS).map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Helper Assignment for this Operator */}
          <div className="bg-amber-50/80 border border-amber-200 p-3 rounded-xl space-y-2">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <span className="text-xs font-black text-amber-950 flex items-center gap-1.5 uppercase">
                <span>🤝 Assigned Helpers with Operator:</span>
                <span className="bg-amber-200 text-amber-900 px-2 py-0.5 rounded-full text-[10px] font-extrabold">
                  {assignedHelpers.length} Helpers
                </span>
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsCrewModalOpen(true)}
                  className="text-xs font-extrabold text-blue-800 bg-white hover:bg-blue-50 border border-blue-300 px-2.5 py-1 rounded-lg transition cursor-pointer shadow-2xs flex items-center gap-1"
                >
                  <Users className="w-3.5 h-3.5 text-blue-600" />
                  <span>👥 Crew & Helper Modal</span>
                </button>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5 items-center">
              {assignedHelpers.map((h, idx) => (
                <span
                  key={idx}
                  className="inline-flex items-center gap-1.5 bg-white border border-amber-300 text-amber-950 font-bold text-xs px-2.5 py-1 rounded-lg shadow-2xs"
                >
                  <span>Helper {idx + 1}: {h}</span>
                  <button
                    type="button"
                    onClick={() => setAssignedHelpers(assignedHelpers.filter((_, i) => i !== idx))}
                    className="text-slate-400 hover:text-rose-600 transition cursor-pointer font-black"
                  >
                    ×
                  </button>
                </span>
              ))}
              {assignedHelpers.length === 0 && (
                <span className="text-xs font-bold text-slate-400 italic">No helpers assigned for this batch yet.</span>
              )}
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
              Select Cut Crates Job from Queue:
            </label>
            <select
              value={selectedPendingJobId}
              onChange={(e) => {
                setSelectedPendingJobId(e.target.value);
                setSelectedCuttingBatchId(''); // Reset selection leakage from previous job
                setIssueCratesQty(''); // Keep empty so operator must enter manually to avoid confusion
              }}
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800 outline-none"
            >
              <option value="">-- SELECT CUT CRATES QUEUE --</option>
              {pendingCutJobs.map((j) => {
                const jm = getJobCuttingMetrics(j);
                const custSuffix = j.customerName ? ` [Customer: ${j.customerName}]` : '';
                const displayCrates = Number(j.availableCuttingCrates) || 0;
                return (
                  <option key={j.id} value={j.id}>
                    {j.id}{custSuffix} - {j.product} [{j.paperBrand || 'ITC'}] (Avail: {displayCrates} Crates = {jm.totalNetPieces.toLocaleString()} Net Blanks)
                  </option>
                );
              })}
            </select>
          </div>

          {selectedPendingJob && (() => {
            const jm = getJobCuttingMetrics(selectedPendingJob);
            const inputCratesNum = parseInt(issueCratesQty, 10) || 0;
            const issuingPcs = inputCratesNum * jm.netPcsPerCrate;
            const displayAvailCrates = Number(selectedPendingJob.availableCuttingCrates) || 0;
            return (
              <div className="space-y-2">
                <div className="p-3.5 bg-indigo-50/90 border border-indigo-200 rounded-xl space-y-2 text-xs text-indigo-950 shadow-2xs">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-extrabold text-sm text-indigo-900">
                        📦 Available Stock: {displayAvailCrates} Cut Crates {selectedPendingJob.customerName ? `[${selectedPendingJob.customerName}]` : ''}
                      </span>
                      <span className="bg-indigo-200/80 text-indigo-900 font-black px-2 py-0.5 rounded text-[11px]">
                        {jm.totalNetPieces.toLocaleString()} Net Flat Blanks
                      </span>
                    </div>
                    <span className="text-[11px] font-bold text-slate-600">
                      Packing: <b>{jm.netPcsPerCrate.toLocaleString()} Net Pcs / Crate</b> (Brand: {selectedPendingJob.paperBrand || 'ITC'})
                    </span>
                  </div>
                  {jm.hasRejectionDeduction && (
                    <div className="bg-white/90 border border-amber-300 px-3 py-1.5 rounded-lg text-amber-900 text-[11px] font-bold flex items-center justify-between flex-wrap gap-1">
                      <span>
                        ✂️ <b>Cutting Minor Rejection Deducted:</b> {jm.cuttingRejectedPcs.toLocaleString()} defect pieces were subtracted across {jm.totalCutCrates || selectedPendingJob.availableCuttingCrates} cut crates.
                      </span>
                      <span className="font-mono text-[10px] bg-amber-100 px-2 py-0.5 rounded border border-amber-200">
                        Net: {jm.netPcsPerCrate.toLocaleString()} pcs/crate (vs {jm.rawStdCutPcs.toLocaleString()} gross std)
                      </span>
                    </div>
                  )}
                  {inputCratesNum > 0 && (
                    <div className="pt-1 border-t border-indigo-200/80 flex items-center justify-between text-[11px]">
                      <span className="text-slate-600 font-semibold">
                        Currently Issuing: <b>{inputCratesNum} Cut Crates</b>
                      </span>
                      <span className="font-extrabold text-indigo-900">
                        = <b>{issuingPcs.toLocaleString()} Net Flat Blanks</b> entering Forming
                      </span>
                    </div>
                  )}
                </div>

                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs space-y-1.5">
                  <span className="font-extrabold text-slate-700 uppercase tracking-wide block text-[11px]">
                    🔍 Cutting Operator Lots Source Breakdown (Traceability):
                  </span>
                  <div className="space-y-1 max-h-48 overflow-y-auto">
                    {(() => {
                      const selectableLots: {
                        id: string;
                        batchId: string;
                        worker: string;
                        shift: string;
                        machine: string;
                        totalQty: number;
                        consumedQty: number;
                        remainingQty: number;
                        date?: string;
                      }[] = [];

                      const cuttingBatches = (selectedPendingJob.runningBatches || []).filter(b => b.stage === 'Cutting' || b.machine?.startsWith('Cutting'));
                      
                      cuttingBatches.forEach(cb => {
                        const totalP = cb.producedQty || 0;
                        const consumedP = cb.consumedQty || 0;
                        
                        if (cb.slices && cb.slices.length > 0) {
                          // Track slice-level totals to find untracked batch-level quantity
                          const slicesTotalP = cb.slices.reduce((sum, s) => sum + (s.producedQty || 0), 0);
                          const slicesConsumedP = cb.slices.reduce((sum, s) => sum + (s.consumedQty || 0), 0);
                          const slicesRemainingP = cb.slices.reduce((sum, s) => sum + Math.max(0, (s.producedQty || 0) - (s.consumedQty || 0)), 0);

                          cb.slices.forEach(slice => {
                            const sliceTotal = slice.producedQty || 0;
                            const sliceConsumed = slice.consumedQty || 0;
                            const sliceRemaining = Math.max(0, sliceTotal - sliceConsumed);
                            selectableLots.push({
                              id: slice.sliceId,
                              batchId: cb.batchId,
                              worker: slice.operator,
                              shift: slice.shift,
                              machine: cb.machine || slice.machine || 'Cutting',
                              totalQty: sliceTotal,
                              consumedQty: sliceConsumed,
                              remainingQty: sliceRemaining,
                              date: slice.date
                            });
                          });

                          // Inject virtual lot for Direct/Untracked batch level crates if remaining exists
                          const untrackedProduced = Math.max(0, totalP - slicesTotalP);
                          const untrackedConsumed = Math.max(0, consumedP - slicesConsumedP);
                          const untrackedRemaining = Math.max(0, (totalP - consumedP) - slicesRemainingP);

                          if (untrackedRemaining > 0) {
                            selectableLots.push({
                              id: cb.batchId, // Use batchId so it is distinct from sliceIds
                              batchId: cb.batchId,
                              worker: cb.worker || 'Direct Forwarded',
                              shift: cb.shift || 'N/A',
                              machine: cb.machine || 'Cutting',
                              totalQty: untrackedProduced,
                              consumedQty: untrackedConsumed,
                              remainingQty: untrackedRemaining,
                              date: cb.startTime?.split(' ')[0]
                            });
                          }
                        } else {
                          selectableLots.push({
                            id: cb.batchId,
                            batchId: cb.batchId,
                            worker: cb.worker,
                            shift: cb.shift,
                            machine: cb.machine || 'Cutting',
                            totalQty: totalP,
                            consumedQty: consumedP,
                            remainingQty: Math.max(0, totalP - consumedP)
                          });
                        }
                      });


                      const totalLotsRemaining = selectableLots.reduce((sum, l) => sum + l.remainingQty, 0);
                      const extraUnassignedCrates = Math.max(0, (selectedPendingJob.availableCuttingCrates || 0) - totalLotsRemaining);
                      if (extraUnassignedCrates > 0) {
                        selectableLots.push({
                          id: `${selectedPendingJob.id}-DIRECT-LOT`,
                          batchId: `${selectedPendingJob.id}-ADMIN-CUT`,
                          worker: 'Admin / Direct Floor Stock',
                          shift: 'DAY',
                          machine: 'Cutting',
                          totalQty: extraUnassignedCrates,
                          consumedQty: 0,
                          remainingQty: extraUnassignedCrates,
                          date: new Date().toISOString().split('T')[0]
                        });
                      }

                      const activeLots = selectableLots.filter(l => l.remainingQty > 0);

                      if (activeLots.length === 0) {
                        return <div className="text-slate-400 italic text-[11px]">No active cutting lot stock found. All lots fully consumed.</div>;
                      }

                      // If no lot is currently selected, pick the first one with remaining quantity
                      const activeSelectionId = selectedCuttingBatchId || activeLots[0]?.id;

                      // Deduplicate lots by ID to prevent inflation
                      const uniqueLots = Array.from(new Map(activeLots.map(l => [l.id, l])).values());
                      return uniqueLots.map(lot => {
                        const isSelected = activeSelectionId === lot.id;
                        
                        return (
                          <div 
                            key={lot.id} 
                            onClick={() => {
                              if (lot.remainingQty > 0) {
                                setSelectedCuttingBatchId(lot.id);
                                setIssueCratesQty(String(Math.min(lot.remainingQty, 2)));
                              }
                            }}
                            className={`p-2.5 rounded-lg border cursor-pointer transition flex items-center justify-between text-[11px] ${
                              isSelected 
                                ? 'bg-indigo-100 border-indigo-500 text-indigo-950 font-bold shadow-xs ring-1 ring-indigo-400' 
                                : lot.remainingQty === 0
                                  ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed opacity-60'
                                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <div className="flex items-center gap-2">
                              <span className="font-mono bg-indigo-50 text-indigo-900 border border-indigo-100 px-2 py-0.5 rounded text-[10px] font-bold">
                                Lot: {lot.id.substring(0, 16)}
                              </span>
                              <span className="font-extrabold text-slate-900">👨‍🏭 {lot.worker}</span>
                              <span className="text-slate-500 font-normal">({lot.machine} | ☀️ {lot.shift})</span>
                            </div>
                            <div className="font-mono text-right shrink-0">
                              <div className={`font-black ${lot.remainingQty > 0 ? 'text-emerald-700' : 'text-slate-400'}`}>
                                {lot.remainingQty} Crates Remaining
                              </div>
                              <div className="text-slate-400 text-[9px] font-medium">({lot.totalQty} Produced, {lot.consumedQty} Consumed)</div>
                            </div>
                          </div>
                        );
                      });
                    })()}
                  </div>
                </div>
              </div>
            );
          })()}

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs font-bold text-slate-700 uppercase">
                Enter Cut Crates to Issue (Cut Crates) *:
              </label>
              <div className="flex items-center gap-1">
                {[1, 2, 4, 8].map((num) => (
                  <button
                    key={num}
                    type="button"
                    onClick={() => setIssueCratesQty(String(num))}
                    className={`px-2 py-0.5 rounded text-[11px] font-bold border transition cursor-pointer ${
                      issueCratesQty === String(num)
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    {num} Crates
                  </button>
                ))}
              </div>
            </div>
            <input
              type="number"
              value={issueCratesQty}
              onChange={(e) => setIssueCratesQty(e.target.value)}
              placeholder="Enter Crates Quantity"
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800 outline-none"
            />
          </div>

          {/* Optional: Daily Log Sheet Start Time & Date Override */}
          <div className="bg-amber-50/50 border border-amber-200/60 rounded-xl p-2.5 text-xs space-y-2">
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showManualTimeOverride}
                onChange={(e) => setShowManualTimeOverride(e.target.checked)}
                className="w-3.5 h-3.5 text-amber-600 focus:ring-amber-500 border-slate-300 rounded cursor-pointer"
              />
              <span className="text-[11px] font-extrabold text-amber-950 flex items-center gap-1.5">
                <span>📋</span>
                <span>लॉग शीट से पुरानी एंट्री भरें (Backdated Log Sheet Mode)</span>
              </span>
            </label>

            {showManualTimeOverride && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-2 pt-2 border-t border-amber-200/50">
                <div>
                  <label className="text-[10px] font-bold text-slate-700 uppercase block mb-0.5">Machine Start Time (e.g. 10:30 AM):</label>
                  <input
                    type="text"
                    value={logSheetStartTime}
                    onChange={(e) => setLogSheetStartTime(e.target.value)}
                    placeholder={`Default: Current Time (${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})`}
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800 outline-none focus:border-amber-500 uppercase"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-slate-700 uppercase block mb-0.5">Log Date (तारीख):</label>
                  <input
                    type="date"
                    value={logSheetDate}
                    onChange={(e) => setLogSheetDate(e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800 outline-none focus:border-amber-500"
                  />
                </div>
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={!selectedPendingJobId}
            className="w-full py-3 bg-[#2b6cb0] hover:bg-[#1a365d] disabled:opacity-50 text-white font-extrabold text-xs rounded-xl transition shadow-xs flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Play className="w-4 h-4 fill-white" />
            <span>Start Forming Run on {selectedMachine}</span>
          </button>
        </form>
      </div>

      {/* ======================================================== */}
      {/* FORMING REELS & TRACEABILITY REGISTER (BOTTOM TEMPLATE MATCHING SLITTING) */}
      {/* ======================================================== */}
      {/* ======================================================== */}
      {/* FORMING REELS & TRACEABILITY REGISTER (BOTTOM TEMPLATE MATCHING SLITTING) */}
      {/* ======================================================== */}
      {(() => {
        // Local state toggle handler
        const handleSort = (column: string) => {
          if (sortColumn === column) {
            setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc');
          } else {
            setSortColumn(column);
            setSortOrder('asc');
          }
        };

        const escapeCSV = (val: any) => {
          if (val === null || val === undefined) return '';
          const str = String(val);
          if (str.includes(',') || str.includes('"') || str.includes('\n')) {
            return `"${str.replace(/"/g, '""')}"`;
          }
          return str;
        };

        // Memoized processed jobs
        const processedJobs = jobs.map((j) => {
          const allReels = getJobAllReels(j);
          const allGsms = getJobAllGsms(j);
          const formBatches = (j.runningBatches || []).filter((b) => b.stage === 'Forming' || b.machine.startsWith('Forming'));
          const formStageLedger = getJobStageShiftLedger(j, 'Forming', state);
          const formPcsStd = j.pcsPerCrateForming || state.crateCapacityMaster?.[j.product]?.formingPcs || 7000;
          const totalFormedPcs = j.totalFormedPieces || ((j.availableFormingCrates || 0) * formPcsStd);
          
          const operatorDefects = formBatches.reduce((sum, b) => sum + (b.scrapPcs || 0), 0);
          const autoAdjustment = Math.max(0, j.formingAdjustmentPcs || 0);
          const totalDefects = operatorDefects + autoAdjustment;

          const totalInCrates = formBatches.reduce((sum, b) => sum + (b.issuedQty || 0), 0);

          const latestLog = (state.logs || []).filter((l) => l.jobId === j.id).slice(-1)[0];
          const entryDate = latestLog?.rawDate || (j.createdAt ? j.createdAt.split('T')[0] : new Date().toISOString().split('T')[0]);
          const entryTime = latestLog?.startTime || (latestLog?.timestamp ? latestLog.timestamp.split(',')[1]?.trim() : '');
          const paperBrand = j.paperBrand || 'ITC';
          const remark = j.customRemark || 'Standard';
          const stock = (j.availableFormingCrates || 0) + (j.availableForQcCrates || 0);
          const hasActiveForming = formBatches.some((b) => b.status === 'Running' || b.status === 'Held');
          const availCutCrates = Number(j.availableCuttingCrates) || 0;
          const isPastFormingStage = j.stage === 'QC' || j.stage === 'Packing' || j.stage === 'Dispatched';
          const isActiveInForming =
            hasActiveForming ||
            availCutCrates > 0 ||
            (!isPastFormingStage && j.stage === 'Forming');
          const isCompletedInForming =
            !hasActiveForming &&
            availCutCrates <= 0 &&
            (isPastFormingStage || formBatches.length > 0 || stock > 0 || (j.totalFormedPieces || 0) > 0);

          // Status representation
          let statusText = j.stage || '';
          if (stock > 0) {
            statusText = `Pending QC (${stock} Crates)`;
          }

          return {
            job: j,
            id: j.id,
            date: entryDate,
            time: entryTime,
            reels: allReels,
            reelsStr: allReels.join(', '),
            gsms: allGsms,
            gsmsStr: allGsms.join(', '),
            mill: paperBrand,
            product: j.product,
            remark: remark,
            stock: stock,
            totalFormedPcs,
            totalDefects,
            operatorDefects,
            totalInCrates,
            statusText,
            formStageLedger,
            formBatches,
            isActiveInForming,
            isCompletedInForming
          };
        });

        const activeCount = processedJobs.filter((item) => item.isActiveInForming).length;
        const completedCount = processedJobs.filter((item) => item.isCompletedInForming).length;

        // 0. Stage Queue Tab Filter
        let filtered = processedJobs;
        if (tableTab === 'ACTIVE') {
          filtered = filtered.filter((item) => item.isActiveInForming);
        } else if (tableTab === 'COMPLETED') {
          filtered = filtered.filter((item) => item.isCompletedInForming);
        }

        // 1. Global Filter
        if (tableSearch.trim()) {
          const q = tableSearch.toLowerCase();
          filtered = filtered.filter((item) => {
            return (
              item.id.toLowerCase().includes(q) ||
              item.reelsStr.toLowerCase().includes(q) ||
              item.gsmsStr.toLowerCase().includes(q) ||
              item.mill.toLowerCase().includes(q) ||
              item.product.toLowerCase().includes(q) ||
              item.remark.toLowerCase().includes(q) ||
              item.statusText.toLowerCase().includes(q) ||
              item.formBatches.some((b) => (b.worker || '').toLowerCase().includes(q) || b.machine.toLowerCase().includes(q) || b.batchId.toLowerCase().includes(q))
            );
          });
        }

        // 2. Column-Specific Filter
        if (showFilters) {
          filtered = filtered.filter((item) => {
            const f = colFilters;
            const matchId = !f.id || item.id.toLowerCase().includes(f.id.toLowerCase());
            const matchDate = !f.date || item.date.toLowerCase().includes(f.date.toLowerCase());
            const matchReel = !f.reel || item.reelsStr.toLowerCase().includes(f.reel.toLowerCase());
            const matchGsm = !f.gsm || item.gsmsStr.toLowerCase().includes(f.gsm.toLowerCase());
            const matchMill = !f.mill || item.mill.toLowerCase().includes(f.mill.toLowerCase());
            const matchProduct = !f.product || item.product.toLowerCase().includes(f.product.toLowerCase());
            const matchRemark = !f.remark || item.remark.toLowerCase().includes(f.remark.toLowerCase());
            const matchStock = !f.stock || String(item.stock).toLowerCase().includes(f.stock.toLowerCase());
            const matchStatus = !f.status || item.statusText.toLowerCase().includes(f.status.toLowerCase());

            return matchId && matchDate && matchReel && matchGsm && matchMill && matchProduct && matchRemark && matchStock && matchStatus;
          });
        }

        // 3. Sort
        if (sortColumn) {
          filtered.sort((a, b) => {
            let valA: any = a[sortColumn as keyof typeof a];
            let valB: any = b[sortColumn as keyof typeof b];

            if (sortColumn === 'reels') {
              valA = a.reelsStr.toLowerCase();
              valB = b.reelsStr.toLowerCase();
            } else if (sortColumn === 'gsm') {
              valA = a.gsmsStr.toLowerCase();
              valB = b.gsmsStr.toLowerCase();
            } else if (sortColumn === 'status') {
              valA = a.statusText.toLowerCase();
              valB = b.statusText.toLowerCase();
            } else if (typeof valA === 'string') {
              valA = valA.toLowerCase();
              valB = (valB || '').toLowerCase();
            }

            if (valA < valB) return sortOrder === 'asc' ? -1 : 1;
            if (valA > valB) return sortOrder === 'asc' ? 1 : -1;
            return 0;
          });
        }

        const exportToCSV = () => {
          const headers = ['Job ID', 'Date', 'Time', 'Reel No.', 'GSM', 'Paper Mill', 'Product', 'Remarks / Lot', 'Stock (Crates)', 'Pieces', 'In (Crates)', 'Out (Crates)', 'Scrap (Pcs)', 'Stage Status'];
          const rows = filtered.map(item => [
            escapeCSV(item.id),
            escapeCSV(item.date),
            escapeCSV(item.time),
            escapeCSV(item.reelsStr),
            escapeCSV(item.gsmsStr),
            escapeCSV(item.mill),
            escapeCSV(item.product),
            escapeCSV(item.remark),
            escapeCSV(item.stock),
            escapeCSV(item.totalFormedPcs),
            escapeCSV(item.totalInCrates),
            escapeCSV(item.stock),
            escapeCSV(item.totalDefects),
            escapeCSV(item.statusText)
          ]);

          const csvContent = '\uFEFF' + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
          const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.setAttribute('href', url);
          link.setAttribute('download', `Forming_Traceability_Register_${new Date().toISOString().split('T')[0]}.csv`);
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
        };

        return (
          <div className="mt-8 pt-6 border-t-2 border-slate-200 space-y-4">
            <div className="flex items-center justify-between flex-wrap gap-3">
              <div>
                <h3 className="text-sm font-black text-slate-900 uppercase tracking-wide flex items-center gap-2 m-0">
                  <Layers className="w-5 h-5 text-teal-600" />
                  <span>Forming Reels & Traceability Register</span>
                </h3>
                <p className="text-xs text-slate-500 m-0">
                  Reel number, GSM, and forward traceability status for each forming job ID
                </p>
                <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl border border-slate-200 mt-2">
                  <button
                    type="button"
                    onClick={() => setTableTab('ACTIVE')}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-black transition cursor-pointer ${
                      tableTab === 'ACTIVE'
                        ? 'bg-teal-600 text-white shadow-xs'
                        : 'text-slate-600 hover:bg-white'
                    }`}
                  >
                    ⚡ Active Queue ({activeCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setTableTab('COMPLETED')}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-black transition cursor-pointer ${
                      tableTab === 'COMPLETED'
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : 'text-slate-600 hover:bg-white'
                    }`}
                  >
                    ✅ Completed / Edit ({completedCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setTableTab('ALL')}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-black transition cursor-pointer ${
                      tableTab === 'ALL'
                        ? 'bg-slate-800 text-white shadow-xs'
                        : 'text-slate-600 hover:bg-white'
                    }`}
                  >
                    All ({processedJobs.length})
                  </button>
                </div>
              </div>
              <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
                <button
                  type="button"
                  onClick={() => setShowFilters(!showFilters)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-extrabold flex items-center gap-1 border transition cursor-pointer ${showFilters ? 'bg-blue-50 text-blue-700 border-blue-300' : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'}`}
                >
                  <Filter className="w-3.5 h-3.5" />
                  <span>{showFilters ? 'Hide Filters' : 'Column Filters'}</span>
                </button>
                <button
                  type="button"
                  onClick={exportToCSV}
                  className="px-2.5 py-1.5 rounded-lg text-xs font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white flex items-center gap-1 border border-emerald-500 transition cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>Export Excel</span>
                </button>
                <div className="relative w-full sm:w-48">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={tableSearch}
                    onChange={(e) => setTableSearch(e.target.value)}
                    placeholder="Quick search..."
                    className="w-full pl-8 pr-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800 outline-none focus:border-indigo-500"
                  />
                </div>
              </div>
            </div>

            <div className="overflow-x-auto bg-white border border-slate-200 rounded-2xl shadow-xs">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-100 text-slate-700 font-bold border-b border-slate-200 text-left">
                    <th className="p-3 cursor-pointer select-none hover:bg-slate-200 transition" onClick={() => handleSort('id')}>
                      <div className="flex items-center gap-1">
                        <span>Job ID</span>
                        {sortColumn === 'id' ? (sortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-blue-600" /> : <ArrowDown className="w-3 h-3 text-blue-600" />) : <ArrowUpDown className="w-3 h-3 text-slate-400" />}
                      </div>
                    </th>
                    <th className="p-3 text-indigo-900 cursor-pointer select-none hover:bg-slate-200 transition" onClick={() => handleSort('date')}>
                      <div className="flex items-center gap-1">
                        <span>Date</span>
                        {sortColumn === 'date' ? (sortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-blue-600" /> : <ArrowDown className="w-3 h-3 text-blue-600" />) : <ArrowUpDown className="w-3 h-3 text-slate-400" />}
                      </div>
                    </th>
                    <th className="p-3 text-blue-900 cursor-pointer select-none hover:bg-slate-200 transition" onClick={() => handleSort('reels')}>
                      <div className="flex items-center gap-1">
                        <span>Reel No.</span>
                        {sortColumn === 'reels' ? (sortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-blue-600" /> : <ArrowDown className="w-3 h-3 text-blue-600" />) : <ArrowUpDown className="w-3 h-3 text-slate-400" />}
                      </div>
                    </th>
                    <th className="p-3 text-amber-900 cursor-pointer select-none hover:bg-slate-200 transition" onClick={() => handleSort('gsm')}>
                      <div className="flex items-center gap-1">
                        <span>GSM</span>
                        {sortColumn === 'gsm' ? (sortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-blue-600" /> : <ArrowDown className="w-3 h-3 text-blue-600" />) : <ArrowUpDown className="w-3 h-3 text-slate-400" />}
                      </div>
                    </th>
                    <th className="p-3 cursor-pointer select-none hover:bg-slate-200 transition" onClick={() => handleSort('mill')}>
                      <div className="flex items-center gap-1">
                        <span>Paper Mill</span>
                        {sortColumn === 'mill' ? (sortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-blue-600" /> : <ArrowDown className="w-3 h-3 text-blue-600" />) : <ArrowUpDown className="w-3 h-3 text-slate-400" />}
                      </div>
                    </th>
                    <th className="p-3 cursor-pointer select-none hover:bg-slate-200 transition" onClick={() => handleSort('product')}>
                      <div className="flex items-center gap-1">
                        <span>Product</span>
                        {sortColumn === 'product' ? (sortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-blue-600" /> : <ArrowDown className="w-3 h-3 text-blue-600" />) : <ArrowUpDown className="w-3 h-3 text-slate-400" />}
                      </div>
                    </th>
                    <th className="p-3 cursor-pointer select-none hover:bg-slate-200 transition" onClick={() => handleSort('remark')}>
                      <div className="flex items-center gap-1">
                        <span>Remarks / Lot</span>
                        {sortColumn === 'remark' ? (sortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-blue-600" /> : <ArrowDown className="w-3 h-3 text-blue-600" />) : <ArrowUpDown className="w-3 h-3 text-slate-400" />}
                      </div>
                    </th>
                    <th className="p-3 text-right cursor-pointer select-none hover:bg-slate-200 transition" onClick={() => handleSort('stock')}>
                      <div className="flex items-center justify-end gap-1">
                        <span>Formed Stock</span>
                        {sortColumn === 'stock' ? (sortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-blue-600" /> : <ArrowDown className="w-3 h-3 text-blue-600" />) : <ArrowUpDown className="w-3 h-3 text-slate-400" />}
                      </div>
                    </th>
                    <th className="p-3 text-right">In / Out / Scrap</th>
                    <th className="p-3 text-center cursor-pointer select-none hover:bg-slate-200 transition" onClick={() => handleSort('status')}>
                      <div className="flex items-center justify-center gap-1">
                        <span>Stage Status</span>
                        {sortColumn === 'status' ? (sortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-blue-600" /> : <ArrowDown className="w-3 h-3 text-blue-600" />) : <ArrowUpDown className="w-3 h-3 text-slate-400" />}
                      </div>
                    </th>
                    <th className="p-3 text-center">Traceability</th>
                  </tr>

                  {showFilters && (
                    <tr className="bg-slate-50 border-b border-slate-200">
                      <td className="p-1">
                        <input
                          type="text"
                          value={colFilters.id}
                          onChange={(e) => setColFilters(prev => ({ ...prev, id: e.target.value }))}
                          placeholder="Filter ID..."
                          className="w-full px-1.5 py-1 border border-slate-300 rounded text-[10px] font-bold text-slate-700 focus:border-blue-500 outline-none"
                        />
                      </td>
                      <td className="p-1">
                        <input
                          type="text"
                          value={colFilters.date}
                          onChange={(e) => setColFilters(prev => ({ ...prev, date: e.target.value }))}
                          placeholder="Filter Date..."
                          className="w-full px-1.5 py-1 border border-slate-300 rounded text-[10px] font-bold text-slate-700 focus:border-blue-500 outline-none"
                        />
                      </td>
                      <td className="p-1">
                        <input
                          type="text"
                          value={colFilters.reel}
                          onChange={(e) => setColFilters(prev => ({ ...prev, reel: e.target.value }))}
                          placeholder="Filter Reel..."
                          className="w-full px-1.5 py-1 border border-slate-300 rounded text-[10px] font-bold text-slate-700 focus:border-blue-500 outline-none"
                        />
                      </td>
                      <td className="p-1">
                        <input
                          type="text"
                          value={colFilters.gsm}
                          onChange={(e) => setColFilters(prev => ({ ...prev, gsm: e.target.value }))}
                          placeholder="Filter GSM..."
                          className="w-full px-1.5 py-1 border border-slate-300 rounded text-[10px] font-bold text-slate-700 focus:border-blue-500 outline-none"
                        />
                      </td>
                      <td className="p-1">
                        <input
                          type="text"
                          value={colFilters.mill}
                          onChange={(e) => setColFilters(prev => ({ ...prev, mill: e.target.value }))}
                          placeholder="Filter Mill..."
                          className="w-full px-1.5 py-1 border border-slate-300 rounded text-[10px] font-bold text-slate-700 focus:border-blue-500 outline-none"
                        />
                      </td>
                      <td className="p-1">
                        <input
                          type="text"
                          value={colFilters.product}
                          onChange={(e) => setColFilters(prev => ({ ...prev, product: e.target.value }))}
                          placeholder="Filter Product..."
                          className="w-full px-1.5 py-1 border border-slate-300 rounded text-[10px] font-bold text-slate-700 focus:border-blue-500 outline-none"
                        />
                      </td>
                      <td className="p-1">
                        <input
                          type="text"
                          value={colFilters.remark}
                          onChange={(e) => setColFilters(prev => ({ ...prev, remark: e.target.value }))}
                          placeholder="Filter Remark..."
                          className="w-full px-1.5 py-1 border border-slate-300 rounded text-[10px] font-bold text-slate-700 focus:border-blue-500 outline-none"
                        />
                      </td>
                      <td className="p-1">
                        <input
                          type="text"
                          value={colFilters.stock}
                          onChange={(e) => setColFilters(prev => ({ ...prev, stock: e.target.value }))}
                          placeholder="Filter Stock..."
                          className="w-full px-1.5 py-1 border border-slate-300 rounded text-[10px] font-bold text-slate-700 focus:border-blue-500 outline-none text-right"
                        />
                      </td>
                      <td className="p-1"></td>
                      <td className="p-1">
                        <input
                          type="text"
                          value={colFilters.status}
                          onChange={(e) => setColFilters(prev => ({ ...prev, status: e.target.value }))}
                          placeholder="Filter Status..."
                          className="w-full px-1.5 py-1 border border-slate-300 rounded text-[10px] font-bold text-slate-700 focus:border-blue-500 outline-none text-center"
                        />
                      </td>
                      <td className="p-1"></td>
                    </tr>
                  )}
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filtered.map((item) => {
                    const j = item.job;
                    return (
                      <tr key={j.id} className="hover:bg-slate-50 transition">
                        <td className="p-2.5 font-mono font-bold text-blue-800">{j.id}</td>
                        <td className="p-2.5 whitespace-nowrap">
                          <div className="flex items-center gap-1 font-bold text-slate-800 text-xs">
                            <Calendar className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                            <span>{item.date}</span>
                          </div>
                          {item.time && <div className="text-[10px] text-slate-400 font-mono ml-4">{item.time}</div>}
                        </td>
                        <td className="p-2.5">
                          <div className="flex flex-wrap gap-1 items-center max-w-[220px]">
                            {item.reels.map((r, idx) => (
                              <span
                                key={idx}
                                className="font-mono font-bold text-[11px] bg-blue-50 text-blue-800 px-1.5 py-0.5 rounded border border-blue-200"
                                title={`Parent Jumbo Reel #${idx + 1}`}
                              >
                                {r}
                              </span>
                            ))}
                            {item.formBatches.length > 0 && (
                              <span className="font-mono text-[10px] bg-purple-50 text-purple-800 px-1 py-0.5 rounded border border-purple-200">
                                Lot: {item.formBatches[0].batchId}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="p-2.5">
                          <div className="flex flex-wrap gap-1 items-center max-w-[190px]">
                            {item.gsms.map((g, gIdx) => (
                              <span
                                key={gIdx}
                                className="font-bold text-[11px] bg-amber-50 text-amber-900 px-1.5 py-0.5 rounded border border-amber-200"
                                title={`GSM #${gIdx + 1}`}
                              >
                                {g}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="p-2.5 font-medium text-slate-800">{item.mill}</td>
                        <td className="p-2.5 font-bold text-slate-700">{item.product}</td>
                        <td className="p-2.5">
                          <div className="text-slate-600 text-xs max-w-[150px] truncate" title={item.remark}>
                            {item.remark}
                          </div>
                          {item.formStageLedger.totalShifts > 1 && (
                            <div className="flex flex-wrap gap-1 mt-1">
                              <span
                                className="bg-blue-50 text-blue-900 border border-blue-200 px-1.5 py-0.5 rounded text-[10px] font-bold inline-flex items-center gap-1 cursor-help"
                                title={item.formStageLedger.items.map(it => `${it.date} | ${it.shift} (${it.operator}): ${it.producedQty} Crates (${it.producedPieces?.toLocaleString() || 0} Pcs), ${it.scrapPcs || 0} Scrap Pcs`).join(' \n ')}
                              >
                                <RotateCcw className="w-2.5 h-2.5 text-blue-600" />
                                <span>{item.formStageLedger.totalShifts} Shifts Handover</span>
                              </span>
                            </div>
                          )}
                        </td>
                        <td className="p-2.5 text-right font-extrabold text-emerald-700">
                          {item.stock} Crates
                          <div className="text-[10px] text-emerald-600 font-semibold">
                            ({item.totalFormedPcs.toLocaleString()} 3D Pcs)
                          </div>
                        </td>
                        <td className="p-2.5 text-right font-mono text-xs">
                          <div className="flex flex-col items-end">
                            <span className="text-slate-700 font-bold">
                              In: {item.totalInCrates > 0 ? `${item.totalInCrates} Crates` : `${j.availableCuttingCrates || 0} Crates`}
                            </span>
                            <span className="text-blue-700 font-medium">
                              Out: {item.stock} Crates
                            </span>
                            {item.totalDefects > 0 && (
                              <span className="text-rose-700 font-bold text-[11px] leading-tight text-right block">
                                Scrap: {item.totalDefects.toLocaleString()} Pcs
                                {j.formingAdjustmentPcs !== undefined && j.formingAdjustmentPcs > 0 ? (
                                  <span className="text-[10px] text-slate-500 font-normal block">
                                    (Operator: {item.operatorDefects.toLocaleString()} + Auto: {j.formingAdjustmentPcs.toLocaleString()})
                                  </span>
                                ) : null}
                              </span>
                            )}
                            {j.formingAdjustmentPcs !== undefined && j.formingAdjustmentPcs < 0 && (
                              <span className="text-amber-700 font-extrabold text-[10px] bg-amber-50 px-1 py-0.5 rounded border border-amber-200 mt-0.5 inline-block" title="Forming auto-adjustment to reconcile piece counts">
                                Adjust: {j.formingAdjustmentPcs.toLocaleString()} Pcs
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="p-2.5 text-center">
                          {item.stock > 0 ? (
                            <span className="text-[10px] font-extrabold bg-purple-100 text-purple-800 border border-purple-300 px-2 py-0.5 rounded-full inline-flex items-center gap-1">
                              Pending QC ({item.stock} Crates)
                            </span>
                          ) : (
                            <span className="text-[10px] font-bold bg-slate-100 text-slate-700 px-2 py-0.5 rounded">
                              {j.stage}
                            </span>
                          )}
                        </td>
                        <td className="p-2.5 text-center">
                          <div className="flex items-center justify-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setGenealogyModalJob(j);
                              }}
                              className="px-2.5 py-1 bg-teal-600 hover:bg-teal-700 text-white rounded-lg font-bold text-[11px] transition shadow-xs inline-flex items-center gap-1 cursor-pointer"
                              title="Track Lot & Shift-wise Genealogy History (ऑपरेटर एवं शिफ्ट वार सम्पूर्ण विवरण)"
                            >
                              <ShieldCheck className="w-3.5 h-3.5" />
                              <span>Track Lot</span>
                            </button>
                            {item.isCompletedInForming && (
                              <button
                                type="button"
                                onClick={() => handleOpenEditFormingJob(j)}
                                className="px-2 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 rounded-lg font-bold text-[11px] transition inline-flex items-center gap-1 cursor-pointer"
                                title="Edit Completed Forming Entry"
                              >
                                <Pencil className="w-3 h-3" />
                                <span>Edit</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {filtered.length === 0 && (
                    <tr>
                      <td colSpan={11} className="p-8 text-center text-slate-400 font-bold text-xs">
                        {tableTab === 'ACTIVE'
                          ? 'No active jobs in Forming queue right now. Completed jobs are under the "✅ Completed / Edit" tab.'
                          : 'No jobs match the selected tab or search filter.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}

      {/* ======================================================== */}
      {/* INLINE MODALS FOR FORWARD, UNISSUE & CANCEL */}
      {/* ======================================================== */}

      {/* Forward Partial Modal */}
      {isForwardModalOpen && activeBatchObj && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl border border-slate-200 animate-in fade-in duration-150">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
              <Zap className="w-5 h-5 text-purple-600" />
              <div>
                <h3 className="text-sm font-extrabold text-slate-900 m-0">Forward Formed Crates to QC Desk</h3>
                <p className="text-[11px] text-slate-500 m-0">Forward formed crates while forming machine continues running</p>
              </div>
            </div>

            <div className="bg-purple-50 p-3 rounded-xl text-xs space-y-1 text-purple-900">
              <div>Job: <b>{activeBatchObj.job.id}</b> ({activeBatchObj.job.product})</div>
              <div>Machine: <b>{selectedMachine}</b> | Operator: <b>{activeBatchObj.batch.worker}</b></div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                Enter Formed Crates to Forward:
              </label>
              <input
                type="number"
                min="1"
                value={forwardQtyInput}
                onChange={(e) => setForwardQtyInput(e.target.value)}
                className="w-full px-3 py-2 border border-purple-300 rounded-lg text-sm font-bold text-slate-800 outline-none"
                autoFocus
              />
              {forwardQtyInput && parseInt(forwardQtyInput, 10) > 0 && (
                <div className="mt-2 text-xs font-bold text-purple-900 bg-purple-100/70 p-2 rounded-lg border border-purple-200 flex items-center justify-between">
                  <span>Equates to 3D Pieces:</span>
                  <span className="font-black text-purple-950">
                    {(parseInt(forwardQtyInput, 10) * effectiveFormPcs).toLocaleString()} 3D Pieces
                  </span>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsForwardModalOpen(false)}
                className="px-4 py-2 text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmForwardToQC}
                className="px-4 py-2 text-xs font-extrabold text-white bg-purple-600 hover:bg-purple-700 rounded-xl cursor-pointer shadow-xs flex items-center gap-1"
              >
                <Check className="w-4 h-4" /> Confirm Forward
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Un-issue Modal */}
      {isUnissueModalOpen && activeBatchObj && (() => {
        const cuttingBatches = (activeBatchObj.job.runningBatches || []).filter(
          b => b.stage === 'Cutting' || b.machine?.startsWith('Cutting')
        );

        const cuttingLotsForJob: {
          id: string;
          batchId: string;
          producedByOperator: string;
          consumedQty: number;
        }[] = [];

        cuttingBatches.forEach(cb => {
          const totalP = cb.producedQty || 0;
          const consumedP = cb.consumedQty || 0;

          if (cb.slices && cb.slices.length > 0) {
            const slicesTotalP = cb.slices.reduce((sum, s) => sum + (s.producedQty || 0), 0);
            const slicesConsumedP = cb.slices.reduce((sum, s) => sum + (s.consumedQty || 0), 0);

            cb.slices.forEach(slice => {
              const sliceConsumed = slice.consumedQty || 0;
              if (sliceConsumed > 0) {
                cuttingLotsForJob.push({
                  id: slice.sliceId,
                  batchId: cb.batchId,
                  producedByOperator: `${slice.operator} (${slice.shift})`,
                  consumedQty: sliceConsumed
                });
              }
            });

            const untrackedConsumed = Math.max(0, consumedP - slicesConsumedP);
            if (untrackedConsumed > 0) {
              cuttingLotsForJob.push({
                id: cb.batchId,
                batchId: cb.batchId,
                producedByOperator: cb.worker || 'Direct Forwarded',
                consumedQty: untrackedConsumed
              });
            }
          } else {
            if (consumedP > 0) {
              cuttingLotsForJob.push({
                id: cb.batchId,
                batchId: cb.batchId,
                producedByOperator: cb.worker || 'Direct/Untracked',
                consumedQty: consumedP
              });
            }
          }
        });

        const chosenLotObj = cuttingLotsForJob.find(l => l.id === unissueTargetLotId);
        const stdCutPcs = standardCutPcs || 10000;
        const totalInputPieces = activeBatchObj.batch.inputPieces || ((activeBatchObj.batch.issuedQty || 0) * stdCutPcs);
        const producedPieces = activeBatchObj.batch.producedPieces || 0;
        const scrapPieces = activeBatchObj.batch.scrapPcs || 0;
        const usedPieces = producedPieces + scrapPieces;
        const remainingPieces = Math.max(0, totalInputPieces - usedPieces);
        const remainingCrates = Math.max(0, Math.floor(remainingPieces / stdCutPcs));

        const maxReturnable = chosenLotObj
          ? Math.min(remainingCrates, chosenLotObj.consumedQty || 0)
          : remainingCrates;

        return (
          <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl border border-slate-200 animate-in fade-in duration-150">
              <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
                <Undo2 className="w-5 h-5 text-amber-600" />
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900 m-0">Issue Return (Un-issue Cut Crates)</h3>
                  <p className="text-[11px] text-slate-500 m-0">Return excess cut crates back to Cutting Stock</p>
                </div>
              </div>

              <div className="bg-amber-50 p-3 rounded-xl text-xs space-y-1 text-amber-900">
                <div>Job: <b>{activeBatchObj.job.id}</b> ({activeBatchObj.job.product})</div>
                <div>Currently Issued to Machine: <b>{activeBatchObj.batch.issuedQty} Crates</b></div>
                {activeBatchObj.batch.sourceOperator && (
                  <div className="text-amber-800 font-semibold flex items-center gap-1">
                    <span>↩️ Original Starting Operator:</span>
                    <span className="font-extrabold bg-amber-200/80 text-amber-950 px-1.5 py-0.5 rounded text-[11px]">
                      👨‍🏭 {activeBatchObj.batch.sourceOperator}
                    </span>
                  </div>
                )}
              </div>

              {cuttingLotsForJob.length > 0 && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                    Select Cutting Operator Lot to Return To:
                  </label>
                  <select
                    value={unissueTargetLotId}
                    onChange={(e) => {
                      setUnissueTargetLotId(e.target.value);
                      const chosenLot = cuttingLotsForJob.find(l => l.id === e.target.value);
                      if (chosenLot) {
                        const cappedQty = Math.min(activeBatchObj.batch.issuedQty || 0, chosenLot.consumedQty || 0);
                        if (parseFloat(unissueQtyInput) > cappedQty || !unissueQtyInput) {
                          setUnissueQtyInput(String(cappedQty));
                        }
                      }
                    }}
                    className="w-full px-3 py-2 border border-amber-300 rounded-lg text-xs font-bold text-slate-800 bg-white outline-none focus:border-amber-500"
                  >
                    {cuttingLotsForJob.map((lot) => (
                      <option key={lot.id} value={lot.id}>
                        👨‍🏭 {lot.producedByOperator} ({lot.id}) — Consumed: {lot.consumedQty || 0} Crates
                      </option>
                    ))}
                    <option value="">
                      Auto-Restore across all consumed lots (LIFO)
                    </option>
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1 flex items-center justify-between">
                  <span>Enter Crates Quantity to Return:</span>
                  {chosenLotObj && (
                    <span className="text-[10px] text-amber-700 font-black">
                      Max: {chosenLotObj.consumedQty} Crates
                    </span>
                  )}
                </label>
                <input
                  type="number"
                  min="1"
                  max={maxReturnable}
                  value={unissueQtyInput}
                  onChange={(e) => {
                    const entered = parseFloat(e.target.value) || 0;
                    if (entered > maxReturnable) {
                      setUnissueQtyInput(String(maxReturnable));
                    } else {
                      setUnissueQtyInput(e.target.value);
                    }
                  }}
                  className="w-full px-3 py-2 border border-amber-300 rounded-lg text-sm font-bold text-slate-800 outline-none focus:border-amber-500"
                  autoFocus
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsUnissueModalOpen(false);
                    setUnissueTargetLotId('');
                  }}
                  className="px-4 py-2 text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmQuickUnissue}
                  className="px-4 py-2 text-xs font-extrabold text-white bg-amber-600 hover:bg-amber-700 rounded-xl cursor-pointer shadow-xs flex items-center gap-1"
                >
                  <Undo2 className="w-4 h-4" /> Confirm Return
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Cancel Run Confirm Modal */}
      {isCancelConfirmOpen && activeBatchObj && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl border border-rose-200 animate-in fade-in duration-150">
            <div className="flex items-center gap-2 border-b border-rose-100 pb-3">
              <AlertCircle className="w-5 h-5 text-rose-600" />
              <div>
                <h3 className="text-sm font-extrabold text-rose-950 m-0">Cancel Forming Run & Return Crates</h3>
                <p className="text-[11px] text-slate-500 m-0">Safely cancel this forming run and restore cut crates</p>
              </div>
            </div>

            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs space-y-1.5 text-rose-900">
              <div>Are you sure you want to cancel Forming Batch on <b>{selectedMachine}</b> for Job <b>{activeBatchObj.job.id}</b>?</div>
              <div className="font-extrabold text-rose-950 bg-white/80 p-2 rounded-lg border border-rose-200">
                📦 {activeBatchObj.batch.issuedQty || 0} Cut Crates will be returned to Cutting Stock immediately.
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsCancelConfirmOpen(false)}
                className="px-4 py-2 text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl cursor-pointer"
              >
                Keep Running
              </button>
              <button
                type="button"
                onClick={handleConfirmCancelRun}
                className="px-4 py-2 text-xs font-extrabold text-white bg-rose-600 hover:bg-rose-700 rounded-xl cursor-pointer shadow-xs flex items-center gap-1"
              >
                <XCircle className="w-4 h-4" /> Cancel & Return All
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* STRICT AUDIT MISMATCH MODAL (ZERO TOLERANCE / ENTRY BLOCKED) */}
      {/* ======================================================== */}
      {auditMismatchError && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-xl w-full p-6 space-y-4 shadow-2xl border-2 border-rose-500 animate-in zoom-in-95 duration-150">
            <div className="flex items-center gap-3 border-b border-rose-100 pb-3 text-rose-700">
              <div className="p-2.5 bg-rose-100 rounded-xl">
                <AlertCircle className="w-7 h-7 text-rose-600" />
              </div>
              <div>
                <h3 className="text-base font-black text-rose-950 uppercase tracking-wide m-0">
                  ⚠️ AUDIT MISMATCH: ENTRY BLOCKED
                </h3>
                <p className="text-xs text-rose-700 font-semibold m-0">
                  Multi-Stage Strict Quantity & Crate Conversion Integrity Audit
                </p>
              </div>
            </div>

            <div className="p-3.5 bg-rose-50 border-2 border-rose-300 rounded-xl">
              <div className="font-mono font-extrabold text-rose-950 text-sm leading-relaxed">
                "{auditMismatchError.details}"
              </div>
            </div>

            {/* Side-by-side verification comparison */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1.5">
                <div className="text-[11px] font-bold text-slate-500 uppercase">1. Issued Input (Cut Crates)</div>
                <div className="text-xl font-black text-slate-800">
                  {auditMismatchError.inputCrates} Cut Crates
                </div>
                <div className="text-slate-600 font-semibold">
                  @ {(standardCutPcs ?? 0).toLocaleString()} Flat Blanks / Crate
                </div>
                <div className="font-black text-blue-900 text-sm pt-1.5 border-t border-slate-200">
                  Total Input: {(auditMismatchError.inputPcs ?? 0).toLocaleString()} Pcs
                </div>
              </div>

              <div className="p-3.5 bg-rose-50/80 border border-rose-200 rounded-xl space-y-1.5">
                <div className="text-[11px] font-bold text-rose-600 uppercase">2. Claimed Output (Forming)</div>
                <div className="text-xl font-black text-rose-950">
                  {auditMismatchError.outputCrates} Formed Crates
                </div>
                <div className="text-rose-700 font-semibold">
                  @ {(effectiveFormPcs ?? 0).toLocaleString()} 3D Pieces / Crate
                </div>
                <div className="font-black text-rose-950 text-sm pt-1.5 border-t border-rose-200">
                  Total Claimed: {(auditMismatchError.outputPcs ?? 0).toLocaleString()} Pcs
                </div>
              </div>
            </div>

            <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-950 space-y-1.5">
              <div className="font-bold flex items-center gap-1.5 text-amber-900">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>Dynamic Packing & Physical Conservation Rule:</span>
              </div>
              <p className="m-0 leading-relaxed text-[11px]">
                Cutting has <b>{(standardCutPcs ?? 0).toLocaleString()} flat blanks</b> per crate while forming has <b>{(effectiveFormPcs ?? 0).toLocaleString()} 3D pieces</b> per crate. Although crate count changes due to volume expansion, <b>total output pieces can never exceed total input pieces</b>. Under Zero Tolerance policy, this entry has been blocked.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setAuditMismatchError(null)}
                className="w-full sm:w-auto px-5 py-2.5 bg-rose-600 hover:bg-rose-700 text-white font-extrabold text-xs rounded-xl transition shadow-xs flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Acknowledge & Correct Quantities</span>
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Lot Genealogy Modal */}
      <LotGenealogyModal
        isOpen={!!genealogyModalJob}
        onClose={() => setGenealogyModalJob(null)}
        job={genealogyModalJob}
        state={state}
      />

      {/* Station Crew Assignment Modal */}
      <StationCrewModal
        isOpen={isCrewModalOpen}
        onClose={() => setIsCrewModalOpen(false)}
        machine={selectedMachine}
        stage="Forming"
        shift={activeBatchObj?.batch?.shift || 'DAY'}
        currentOperator={activeBatchObj?.batch?.worker || ''}
        currentHelpers={activeBatchObj?.batch?.helpers || []}
        state={state}
        onConfirmCrew={handleConfirmCrew}
      />

      {/* Shift Handover Modal */}
      {activeBatchObj && (
        <ShiftHandoverModal
          isOpen={isShiftHandoverModalOpen}
          onClose={() => setIsShiftHandoverModalOpen(false)}
          batch={activeBatchObj.batch}
          job={activeBatchObj.job}
          machine={selectedMachine}
          stageName="Forming"
          availableWorkers={formWorkers}
          unitLabel="Formed Crates"
          piecesPerUnit={effectiveFormPcs}
          initialProducedQty={parseFloat(outputCrates) || undefined}
          initialLoosePieces={parseInt(loosePiecesInput, 10) || undefined}
          initialScrapQty={parseFloat(scrapPcs) || undefined}
          onConfirmHandover={handleConfirmShiftHandover}
        />
      )}

      {/* Edit Completed Forming Entry Modal */}
      {editingCompletedJob && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEditedFormingJob}
            className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl border border-slate-200 animate-in fade-in duration-150"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <Pencil className="w-5 h-5 text-amber-600" />
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900 m-0">Edit Completed Forming Entry</h3>
                  <p className="text-[11px] text-slate-500 m-0">
                    Job #{editingCompletedJob.id} ({editingCompletedJob.product})
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingCompletedJob(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Avail. Formed Crates (QC Queue)</label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  value={editAvailFormCrates}
                  onChange={(e) => setEditAvailFormCrates(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg font-bold text-slate-900 outline-none focus:border-teal-500"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Total Formed 3D Pieces</label>
                <input
                  type="number"
                  min="0"
                  value={editTotalFormedPieces}
                  onChange={(e) => setEditTotalFormedPieces(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg font-bold text-slate-900 outline-none focus:border-teal-500"
                />
              </div>
              <div className="col-span-2">
                <label className="block font-bold text-slate-700 mb-1">Forming Scrap / Rejected (Pcs)</label>
                <input
                  type="number"
                  min="0"
                  value={editFormScrapPcs}
                  onChange={(e) => setEditFormScrapPcs(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg font-bold text-slate-900 outline-none focus:border-teal-500"
                />
              </div>
              <div className="col-span-2">
                <label className="block font-bold text-slate-700 mb-1">Remark / Lot Note</label>
                <input
                  type="text"
                  value={editFormRemark}
                  onChange={(e) => setEditFormRemark(e.target.value)}
                  placeholder="Optional correction note..."
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg font-bold text-slate-900 outline-none focus:border-teal-500"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setEditingCompletedJob(null)}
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
