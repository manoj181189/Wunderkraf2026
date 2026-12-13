import React, { useState, useEffect } from 'react';
import { ArrowLeft, Scissors, Play, Pause, Square, Zap, Undo2, XCircle, Check, X, Layers, AlertCircle, Box, Wrench, Search, Shield, ShieldCheck, CheckCircle2, AlertTriangle, RotateCcw, Calendar, Clock, Droplets, Users, UserCheck, Recycle, ChevronDown, ChevronUp, Lock, Pencil, Plus, Filter, ArrowUp, ArrowDown, ArrowUpDown, FileSpreadsheet } from 'lucide-react';
import { FactoryState, WipLot, Job, ProductType, RunningBatch, OperatorRunSlice, LogEntry, GlueUsageEntry, AuditLog, ShiftHandoverRecord } from '../../types';
import { logAuditTrail } from '../../lib/audit';
import { PRODUCTS, DEPT_WORKERS, MACHINES } from '../../lib/constants';
import { getCurrentExpectedShift, getJobAllReels, getJobReelsSummary, getJobReelItemsBreakdown, getJobAllGsms, getJobPlannedLayers } from '../../lib/utils';
import { getJobStageShiftLedger } from '../../lib/shiftSlices';
import { getNumberingMaster, generateCuttingBatchId } from '../../lib/numberingMaster';
import { MachineBreakdownBanner } from '../MachineBreakdownBanner';
import { LotGenealogyModal } from '../LotGenealogyModal';
import { ShiftHandoverModal } from '../ShiftHandoverModal';
import { StationCrewModal } from '../StationCrewModal';
import { GlueUsageModal } from '../GlueUsageModal';
import { autoRegisterWorker, autoRegisterCrew } from '../../lib/workerUtils';
import { LiveFloorManpowerTracker } from '../LiveFloorManpowerTracker';

interface CuttingViewProps {
  state: FactoryState;
  onBackToHub: () => void;
  onSaveState: (state: FactoryState) => void;
  onOpenHoldModal: (machineName: string) => void;
  onOpenAttendModal?: (machineName: string) => void;
  onNavigateToTraceability?: (query: string) => void;
  currentUser?: { username: string; perms: string[] } | null;
}

const DEFAULT_PCS_PER_KG_MAP: Record<string, number> = {
  Spoon: 500,
  Fork: 520,
  Knife: 480,
  'Dessert Spoon': 550,
  Tea: 600
};

export const CuttingView: React.FC<CuttingViewProps> = ({
  state,
  onBackToHub,
  onSaveState,
  onOpenHoldModal,
  onOpenAttendModal,
  onNavigateToTraceability,
  currentUser
}) => {
  const { jobs, shiftConfig } = state;
  const cutFloorWorkers = (state.floorWorkers || []).filter(w => w.department === 'Cutting');
  const cutOperators = Array.from(new Set(cutFloorWorkers.filter(w => w.role === 'OPERATOR').map(w => w.name)));
  const cutWorkers = cutOperators.length > 0
    ? cutOperators
    : Array.from(new Set(state.deptWorkers?.['Cutting'] || DEPT_WORKERS['Cutting'] || ['Operator']));

  const currentSupervisor = currentUser?.username || 'cut_supervisor';

  const [filterProduct, setFilterProduct] = useState<string>('');
  const [selectedMachine, setSelectedMachine] = useState('Cutting-1');
  const [shift, setShift] = useState<'DAY' | 'NIGHT'>(() => getCurrentExpectedShift(shiftConfig));
  const [operatorName, setOperatorName] = useState(cutWorkers[0] || 'Operator');
  const [selectedPendingJobId, setSelectedPendingJobId] = useState('');
  const [issueRollsQty, setIssueRollsQty] = useState('');
  const [showActiveWindingSequence, setShowActiveWindingSequence] = useState(false);
  const [stackDirection, setStackDirection] = useState<'outer-to-inner' | 'inner-to-outer'>('outer-to-inner');

  const [outputCrates, setOutputCrates] = useState('');
  const [loosePiecesInput, setLoosePiecesInput] = useState('0');
  const [pcsPerCrateOverride, setPcsPerCrateOverride] = useState<string>('');
  const [scrapKg, setScrapKg] = useState('0');
  const [pcsPerKgInput, setPcsPerKgInput] = useState<string>('');
  const [rejectedPcsInput, setRejectedPcsInput] = useState<string>('');
  const [selectedActiveBatchId, setSelectedActiveBatchId] = useState('');

  // Daily Production Log Sheet Manual Time/Date Overrides (For delayed supervisor entry)
  const [logSheetStartTime, setLogSheetStartTime] = useState('');
  const [logSheetStopTime, setLogSheetStopTime] = useState('');
  const [logSheetDate, setLogSheetDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [showManualTimeOverride, setShowManualTimeOverride] = useState(false);
  const [showManualStopTimeOverride, setShowManualStopTimeOverride] = useState(false);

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
  const [actualGlueConsumed, setActualGlueConsumed] = useState<string>('');
  const [glueIssueInput, setGlueIssueInput] = useState<string>('');
  const [glueSuccessMsg, setGlueSuccessMsg] = useState<string>('');
  const [isDirectEditGlueOpen, setIsDirectEditGlueOpen] = useState(false);
  const [directGlueInput, setDirectGlueInput] = useState('');
  const [showSpecModal, setShowSpecModal] = useState(false);
  const [lastShownSpecBatchId, setLastShownSpecBatchId] = useState('');

  // Assigned Helpers for Cutting Station
  const [assignedHelpers, setAssignedHelpers] = useState<string[]>([]);
  const [newHelperInput, setNewHelperInput] = useState('');

  // Dialog states for Quick Actions (Replacing window.prompt)
  const [isForwardModalOpen, setIsForwardModalOpen] = useState(false);
  const [forwardQtyInput, setForwardQtyInput] = useState('');

  const [isUnissueModalOpen, setIsUnissueModalOpen] = useState(false);
  const [unissueQtyInput, setUnissueQtyInput] = useState('');

  const [isCancelConfirmOpen, setIsCancelConfirmOpen] = useState(false);

  const [overridePasswordInput, setOverridePasswordInput] = useState('');
  const [overrideError, setOverrideError] = useState<string | null>(null);
  const [toastBanner, setToastBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const showToast = (type: 'success' | 'error', text: string) => {
    setToastBanner({ type, text });
    setTimeout(() => {
      setToastBanner((prev) => (prev?.text === text ? null : prev));
    }, 6000);
  };

  const renderWindingSequence = (job: Job) => {
    const plannedLayers = getJobPlannedLayers(job, null);
    if (!plannedLayers || plannedLayers.length === 0) return null;

    // Flatten the layer groups to physical layers
    const physicalLayers: { index: number; gsm: number | string; type: 'Plain' | 'Printed' }[] = [];
    let currentNum = 1;
    plannedLayers.forEach((layer) => {
      const reels = Number(layer.requiredReels) || 1;
      for (let i = 0; i < reels; i++) {
        physicalLayers.push({
          index: currentNum,
          gsm: layer.gsm,
          type: layer.type,
        });
        currentNum++;
      }
    });

    const totalLayers = physicalLayers.length;
    const isOuterToInner = stackDirection === 'outer-to-inner';
    const displayedLayers = isOuterToInner ? [...physicalLayers].reverse() : physicalLayers;

    return (
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-3 shadow-3xs">
        <div className="flex items-center justify-between flex-wrap gap-2 border-b border-slate-200 pb-2">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-indigo-600 animate-pulse" />
            <span className="font-extrabold text-xs uppercase text-slate-800 tracking-wider">
              🔄 Spiral Winding Layup Sequence (पाइप वाइंडिंग लेयर सीक्वेंस)
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[10px] text-slate-500 font-bold uppercase">View Stack:</span>
            <div className="inline-flex rounded-md shadow-3xs" role="group">
              <button
                type="button"
                onClick={() => setStackDirection('outer-to-inner')}
                className={`px-2 py-1 text-[10px] font-bold border rounded-l-md transition ${
                  isOuterToInner
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
              >
                Outside-In (बाहर से अंदर)
              </button>
              <button
                type="button"
                onClick={() => setStackDirection('inner-to-outer')}
                className={`px-2 py-1 text-[10px] font-bold border-t border-b border-r rounded-r-md transition ${
                  !isOuterToInner
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
              >
                Inside-Out (अंदर से बाहर)
              </button>
            </div>
          </div>
        </div>

        <div className="text-[11px] font-semibold text-slate-600 leading-normal bg-indigo-50/50 p-2.5 rounded-lg border border-indigo-100/60 flex gap-2">
          <span className="text-indigo-600 text-sm">💡</span>
          <span>
            {isOuterToInner ? (
              <span>Showing layers from <b>Outermost (Last)</b> at top to <b>Innermost (First)</b> at bottom.</span>
            ) : (
              <span>Showing layers from <b>Innermost (First)</b> at top to <b>Outermost (Last)</b> at bottom.</span>
            )}
            {" "}Mandrel winding starts at <b>Layer 1 (Innermost)</b> and finishes at <b>Layer {totalLayers} (Outermost)</b>.
          </span>
        </div>

        <div className="relative border-l-2 border-indigo-200 pl-4 ml-1.5 space-y-2 py-1">
          <div className="absolute left-[-5px] top-0 w-2.5 h-2.5 rounded-full bg-indigo-500 border border-white" />
          
          {displayedLayers.map((layer) => {
            const isFirst = layer.index === 1;
            const isLast = layer.index === totalLayers;
            const isPrinted = layer.type === 'Printed';

            return (
              <div 
                key={layer.index}
                className={`relative p-2.5 rounded-lg border flex items-center justify-between gap-3 transition-all ${
                  isPrinted 
                    ? 'bg-purple-50 border-purple-200 text-purple-950' 
                    : isLast || isFirst
                      ? 'bg-indigo-50/50 border-indigo-200 text-indigo-950 font-bold'
                      : 'bg-white border-slate-200 font-medium'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <span className={`w-6 h-6 rounded-full font-black text-xs flex items-center justify-center border ${
                    isPrinted
                      ? 'bg-purple-600 text-white border-purple-700'
                      : isLast || isFirst
                        ? 'bg-indigo-600 text-white border-indigo-700'
                        : 'bg-slate-100 text-slate-700 border-slate-300'
                  }`}>
                    {layer.index}
                  </span>

                  <div className="flex flex-col">
                    <span className="font-extrabold text-xs flex items-center gap-1.5 flex-wrap">
                      <span>{layer.gsm} GSM {isPrinted ? 'Printed' : 'Plain'}</span>
                      {isPrinted && (
                        <span className="bg-purple-100 text-purple-800 text-[9px] font-black px-1.5 py-0.2 rounded border border-purple-200 uppercase tracking-wide">
                          🎨 Printed Layer
                        </span>
                      )}
                    </span>
                    <span className="text-[10px] text-slate-500 font-medium mt-0.5">
                      Position: {isFirst ? '🏆 Innermost / First Layer (Mandrel Side - अंदर का पहला लेयर)' : isLast ? '⭐ Outermost / Last Layer (Outer Jacket - बाहर का आखिरी लेयर)' : `Intermediate Layer #${layer.index}`}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {isFirst && (
                    <span className="bg-rose-100 text-rose-800 border border-rose-200 text-[9px] font-extrabold px-2 py-0.5 rounded">
                      FIRST LAYER (शुरुआती लेयर)
                    </span>
                  )}
                  {isLast && (
                    <span className="bg-emerald-100 text-emerald-800 border border-emerald-200 text-[9px] font-extrabold px-2 py-0.5 rounded">
                      LAST LAYER (आखिरी लेयर)
                    </span>
                  )}
                </div>
              </div>
            );
          })}
          
          <div className="absolute left-[-5px] bottom-0 w-2.5 h-2.5 rounded-full bg-indigo-500 border border-white" />
        </div>
      </div>
    );
  };

  // Strict Quantity & Crate Audit Error Modal State
  const [auditMismatchError, setAuditMismatchError] = useState<{
    outputPcs: number;
    outputCrates: number;
    inputPcs: number;
    inputCrates: number;
    scrapPcs?: number;
    details: string;
  } | null>(null);

  // Genealogy Modal Job State
  const [genealogyModalJob, setGenealogyModalJob] = useState<Job | null>(null);

  // Shift Handover Modal State
  const [isShiftHandoverModalOpen, setIsShiftHandoverModalOpen] = useState(false);

  // Dialog states for Glue Usage & Station Crew Modals
  const [isGlueModalOpen, setIsGlueModalOpen] = useState(false);
  const [isCrewModalOpen, setIsCrewModalOpen] = useState(false);
  const [showLiveManpowerRoster, setShowLiveManpowerRoster] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Option B Surplus Modal State
  const [showSurplusModal, setShowSurplusModal] = useState(false);
  const [surplusData, setSurplusData] = useState<{
    surplusPcs: number;
    surplusCrates: number;
    childJobId: string;
    parentJobId: string;
    targetQty: number;
    cumulativeOutputPieces: number;
  } | null>(null);
  const [selectedSurplusOption, setSelectedSurplusOption] = useState<'current_customer' | 'next_customer' | 'buffer'>('current_customer');
  const [targetNextJobId, setTargetNextJobId] = useState<string>('');

  // Edit Completed Cutting Entry Modal State
  const [editingCompletedJob, setEditingCompletedJob] = useState<Job | null>(null);
  const [editAvailCutCrates, setEditAvailCutCrates] = useState('');
  const [editTotalCutPieces, setEditTotalCutPieces] = useState('');
  const [editCutScrapKg, setEditCutScrapKg] = useState('');
  const [editCutRejectedPcs, setEditCutRejectedPcs] = useState('');
  const [editGlueUsageKg, setEditGlueUsageKg] = useState('');
  const [editCutRemark, setEditCutRemark] = useState('');

  const handleOpenEditCuttingJob = (job: Job) => {
    setEditingCompletedJob(job);
    setEditAvailCutCrates(String(job.availableCuttingCrates ?? 0));
    setEditTotalCutPieces(String(job.totalCutPieces ?? 0));
    setEditCutScrapKg(String(job.cuttingMaterialScrapKg ?? job.cuttingScrapKg ?? 0));
    setEditCutRejectedPcs(String(job.cuttingRejectedPcs ?? job.cuttingScrapPcs ?? 0));
    setEditGlueUsageKg(String(job.glueUsageKg ?? 0));
    setEditCutRemark(job.customRemark || '');
  };

  const handleSaveEditedCuttingJob = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCompletedJob) return;

    const newCrates = Math.max(0, parseFloat(editAvailCutCrates) || 0);
    const newCutPieces = Math.max(0, parseInt(editTotalCutPieces, 10) || 0);
    const newScrapKg = Math.max(0, parseFloat(editCutScrapKg) || 0);
    const newRejectedPcs = Math.max(0, parseInt(editCutRejectedPcs, 10) || 0);
    const newGlueKg = Math.max(0, parseFloat(editGlueUsageKg) || 0);
    const newRemark = editCutRemark.trim();

    const updatedJobs = jobs.map((j) => {
      if (j.id !== editingCompletedJob.id) return j;
      return {
        ...j,
        availableCuttingCrates: newCrates,
        totalCutPieces: newCutPieces,
        cuttingScrapKg: newScrapKg,
        cuttingMaterialScrapKg: newScrapKg,
        cuttingRejectedPcs: newRejectedPcs,
        cuttingScrapPcs: newRejectedPcs,
        glueUsageKg: newGlueKg,
        customRemark: newRemark || j.customRemark
      };
    });

    const now = new Date();
    const auditLog: LogEntry = {
      jobId: editingCompletedJob.id,
      product: editingCompletedJob.product,
      stage: 'Cutting',
      machine: 'CUT-EDIT',
      shift,
      action: `✏️ Completed Cutting Entry Edited: Avail Crates=${newCrates}, Cut Blanks=${newCutPieces.toLocaleString()}, Scrap=${newScrapKg} KG, Rejected=${newRejectedPcs} Pcs, Glue=${newGlueKg} KG | By ${currentSupervisor}`,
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
    showToast('success', `✅ Cutting Entry Updated for Job [${editingCompletedJob.id}]!`);
  };

  // Pending queue of slit rolls ready for Cutting
  let pendingSlitJobs = jobs.filter((j) => {
    // Exclude jobs that are already completed at Cutting or moved downstream
    if (
      j.stage === 'Cutting Completed' ||
      j.stage === 'Forming' ||
      j.stage === 'QC' ||
      j.stage === 'Packing' ||
      j.stage === 'Dispatched' ||
      j.status === 'CUTTING_COMPLETED' ||
      j.status === 'Completed'
    ) {
      return false;
    }

    const parentJob = j.parentJobId ? jobs.find(p => p.id === j.parentJobId) : null;
    const targetJobForSlit = parentJob || j;

    const plannedLayers = targetJobForSlit.targetLayers || 8;
    const completedReelsCount = (targetJobForSlit.reelsList || []).filter((r) => (r.rolls || 0) > 0).length;
    const hasAllLayersSlit = completedReelsCount >= plannedLayers && plannedLayers > 0;
    const isSlitStageDone =
      targetJobForSlit.stage === 'Slitting Completed' ||
      targetJobForSlit.status === 'READY_FOR_CUTTING';

    const hasCuttingStartedOnSource = (targetJobForSlit.runningBatches || []).some(
      (b) => b.stage === 'Cutting' || b.machine?.startsWith('Cutting')
    ) || jobs.some(
      (c) => c.parentJobId === targetJobForSlit.id && (c.runningBatches || []).some((b) => b.stage === 'Cutting' || b.machine?.startsWith('Cutting'))
    );

    // Respect explicit 0 availableRolls once Slitting/Cutting tracking is initialized
    const rollsCount =
      targetJobForSlit.availableRolls !== undefined
        ? targetJobForSlit.availableRolls
        : (isSlitStageDone && !hasCuttingStartedOnSource
            ? (completedReelsCount > 0 ? completedReelsCount : plannedLayers)
            : 0);

    const hasRolls = rollsCount > 0;

    // If it's a child job, it is ready for cutting if the parent still has available rolls
    if (j.parentJobId) {
      const parentIsReady = parentJob && (
        parentJob.status === 'READY_FOR_CUTTING' ||
        parentJob.status === 'CUTTING_IN_PROGRESS' ||
        parentJob.stage === 'Slitting Completed' ||
        hasAllLayersSlit
      );
      return hasRolls && Boolean(parentIsReady);
    }

    // If it is a parent job with child jobs, hide parent and show child jobs instead
    const hasChildren = jobs.some(child => child.parentJobId === j.id);
    if (hasChildren) {
      return false;
    }

    const isReadyOrInProgress =
      j.status === 'READY_FOR_CUTTING' ||
      j.status === 'CUTTING_IN_PROGRESS' ||
      j.stage === 'Slitting Completed' ||
      j.stage === 'Cutting' ||
      hasAllLayersSlit;

    return hasRolls && isReadyOrInProgress;
  });
  if (filterProduct) {
    pendingSlitJobs = pendingSlitJobs.filter((j) => j.product === filterProduct);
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

  // Note: Glue specification pop-up on machine start has been disabled per user request.
  // Machine starts immediately without blocking modal.

  useEffect(() => {
    if (activeBatchObj?.job) {
      const savedVal = activeBatchObj.job.pcsPerCrateCutting;
      if (savedVal) {
        setPcsPerCrateOverride(String(savedVal));
      } else {
        const masterVal = state.crateCapacityMaster?.[activeBatchObj.job.product]?.cuttingPcs;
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
      const existingGlue = activeBatchObj.batch.glueUsageKg ?? activeBatchObj.job?.glueUsageKg ?? 0;
      setActualGlueConsumed(existingGlue > 0 ? String(existingGlue) : '');
      setDirectGlueInput(existingGlue > 0 ? String(existingGlue) : '');
      setGlueIssueInput('');
      setGlueSuccessMsg('');
    }
  }, [activeBatchObj?.job?.id, activeBatchObj?.batch?.batchId, activeBatchObj?.batch?.worker]);

  const handlePcsPerCrateChange = (val: string) => {
    setPcsPerCrateOverride(val);
    if (activeBatchObj) {
      const parsedPcs = parseInt(val, 10);
      if (!isNaN(parsedPcs) && parsedPcs > 0) {
        const updatedJobs = state.jobs.map((j) => {
          if (j.id === activeBatchObj.job.id) {
            return {
              ...j,
              pcsPerCrateCutting: parsedPcs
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

  const standardCutPcs = activeBatchObj?.job.pcsPerCrateCutting || (activeBatchObj ? state.crateCapacityMaster?.[activeBatchObj.job.product]?.cuttingPcs : 10000) || 10000;
  const effectiveCutPcs = pcsPerCrateOverride !== '' ? (parseInt(pcsPerCrateOverride, 10) || standardCutPcs) : standardCutPcs;

  const defaultPcsPerKg = activeBatchObj?.job.cuttingPcsPerKg || activeBatchObj?.batch.pcsPerKg || (activeBatchObj ? (state.pcsPerKgMaster?.[activeBatchObj.job.product] || 500) : 500);
  const effectivePcsPerKg = pcsPerKgInput !== '' ? (parseFloat(pcsPerKgInput) || defaultPcsPerKg) : defaultPcsPerKg;

  // CRITICAL USER DIRECTIVE:
  // User requirement: Add separate cutting scrap. Extra material scrap from cutting should not minus from pieces. Only reject pieces will minus. Keep them separate.
  // 1. Cutting Material Scrap (KG) = Extra paper scrap/trim. NEVER subtracted from pieces!
  // 2. Rejected Pieces (Pcs) = Defective blanks. ONLY this is subtracted from gross pieces!
  const handleScrapKgChange = (val: string) => {
    setScrapKg(val);
  };

  const handleRejectedPcsChange = (val: string) => {
    setRejectedPcsInput(val);
  };

  const handlePcsPerKgChange = (val: string) => {
    setPcsPerKgInput(val);
  };

  // Additive / Cumulative Glue Logic:
  // User issues e.g. 5 KG -> clicks OK/Save -> total becomes 5 KG and transaction logged.
  // Next time issues 10 KG -> clicks OK/Save -> total becomes 15 KG.
  const handleConfirmAddGlue = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!activeBatchObj) {
      showToast('error', '⚠️ No active cutting batch selected!');
      return;
    }
    const issueQty = parseFloat(glueIssueInput);
    if (isNaN(issueQty) || issueQty <= 0) {
      showToast('error', '⚠️ कृपया सही ग्लू मात्रा (KG) दर्ज करें! जैसे 5 या 10.');
      return;
    }

    const { job, batch } = activeBatchObj;
    const currentBatchTotal = batch.glueUsageKg || 0;
    const newBatchTotal = Number((currentBatchTotal + issueQty).toFixed(2));
    const currentJobTotal = job.glueUsageKg || 0;
    const newJobTotal = Number((currentJobTotal + issueQty).toFixed(2));
    const brandToDeduct = job.targetGlueBrand || batch.glueBrand || 'Pidilite W-10 (Food Grade Adhesive)';

    const now = new Date();
    const nowTime = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const todayStr = now.toISOString().split('T')[0];

    const glueEntry: GlueUsageEntry = {
      id: `GLUE-LOG-${Date.now()}`,
      jobId: job.id,
      batchId: batch.batchId,
      stage: 'Cutting',
      machine: selectedMachine,
      shift: batch.shift || shift || 'DAY',
      operator: batch.worker || operatorName,
      date: todayStr,
      time: nowTime,
      glueBrand: brandToDeduct,
      quantityKg: issueQty,
      product: job.product,
      user: 'cut_operator',
      createdAt: now.toISOString(),
      notes: `Issued on ${selectedMachine} by ${batch.worker || operatorName}`
    };

    // Deduct issueQty from received adhesive material requisitions
    let remainingToDeduct = issueQty;
    const updatedRequisitions = (state.materialRequisitions || []).map((req) => {
      if (
        remainingToDeduct > 0 &&
        ((req.itemName && req.itemName.toLowerCase().includes('glue')) ||
          (req.itemCategory && req.itemCategory.toLowerCase().includes('adhesive'))) &&
        (req.status === 'RECEIVED' || req.status === 'ACKNOWLEDGED') &&
        (req.receivedQty || 0) > 0
      ) {
        const deduct = Math.min(remainingToDeduct, req.receivedQty || 0);
        remainingToDeduct -= deduct;
        return {
          ...req,
          receivedQty: Number(((req.receivedQty || 0) - deduct).toFixed(2))
        };
      }
      return req;
    });

    const updatedJobs = jobs.map((j) => {
      if (j.id !== job.id) return j;
      return {
        ...j,
        glueUsageKg: newJobTotal,
        glueBrand: brandToDeduct,
        glueEntries: [...(j.glueEntries || []), glueEntry],
        runningBatches: (j.runningBatches || []).map((b) => {
          if (b.batchId !== batch.batchId) return b;
          return {
            ...b,
            glueBrand: brandToDeduct,
            glueUsageKg: newBatchTotal,
            glueEntries: [...(b.glueEntries || []), glueEntry]
          };
        })
      };
    });

    const auditLog: LogEntry = {
      jobId: job.id,
      product: job.product,
      stage: 'Cutting',
      machine: selectedMachine,
      shift: batch.shift || 'DAY',
      action: `💧 Adhesive Glue Added: +${issueQty} KG | New Cumulative Total: ${newBatchTotal} KG | Brand: ${brandToDeduct} | Op: ${batch.worker || operatorName}`,
      worker: batch.worker || operatorName,
      user: 'cut_operator',
      rawDate: todayStr,
      timestamp: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })
    };

    onSaveState({
      ...state,
      jobs: updatedJobs,
      materialRequisitions: updatedRequisitions,
      glueUsageLogs: [glueEntry, ...(state.glueUsageLogs || [])],
      logs: [auditLog, ...(state.logs || [])]
    });

    setGlueIssueInput('');
    setActualGlueConsumed(String(newBatchTotal));
    setDirectGlueInput(String(newBatchTotal));
    setGlueSuccessMsg(`✅ +${issueQty} KG ग्लू सफलतापूर्वक सेव हो गया! कुल ग्लू खपत: ${newBatchTotal} KG`);
    setTimeout(() => setGlueSuccessMsg(''), 8000);
  };

  const handleDirectSetGlueTotal = () => {
    if (!activeBatchObj) return;
    const num = parseFloat(directGlueInput);
    if (isNaN(num) || num < 0) {
      showToast('error', '⚠️ कृपया सही कुल ग्लू मात्रा (>= 0) दर्ज करें!');
      return;
    }
    const { job, batch } = activeBatchObj;
    const brandToDeduct = job.targetGlueBrand || batch.glueBrand || 'Pidilite W-10 (Food Grade Adhesive)';

    const updatedJobs = jobs.map((j) => {
      if (j.id !== job.id) return j;
      return {
        ...j,
        glueUsageKg: num,
        glueBrand: brandToDeduct,
        runningBatches: (j.runningBatches || []).map((b) => {
          if (b.batchId !== batch.batchId) return b;
          return {
            ...b,
            glueBrand: brandToDeduct,
            glueUsageKg: num
          };
        })
      };
    });

    onSaveState({
      ...state,
      jobs: updatedJobs
    });
    setActualGlueConsumed(String(num));
    setIsDirectEditGlueOpen(false);
    showToast('success', `✅ कुल ग्लू खपत सीधे ${num} KG पर अपडेट हो गई।`);
  };

  const handleGlueConsumedChange = (val: string) => {
    setActualGlueConsumed(val);
    if (!activeBatchObj) return;
    const numericVal = parseFloat(val) || 0;
    const brandToDeduct = activeBatchObj.job.targetGlueBrand || 'Pidilite W-10 (Food Grade Adhesive)';

    const updatedJobs = jobs.map((j) => {
      if (j.id !== activeBatchObj.job.id) return j;
      return {
        ...j,
        glueUsageKg: numericVal,
        glueBrand: brandToDeduct,
        runningBatches: (j.runningBatches || []).map((b) => {
          if (b.batchId !== activeBatchObj.batch.batchId) return b;
          return {
            ...b,
            glueBrand: brandToDeduct,
            glueUsageKg: numericVal
          };
        })
      };
    });

    onSaveState({
      ...state,
      jobs: updatedJobs
    });
  };

  // Live output numbers: Crates (in pcs) + Loose Pieces (-) ONLY Rejected Pieces = Net Main Counter Output
  // Cutting Material Scrap (in KG) is extra scrap recorded separately and NEVER subtracted from pieces!
  const liveCratesDone = parseFloat(outputCrates) || 0;
  const liveLooseDone = parseInt(loosePiecesInput, 10) || 0;
  const liveScrapKgVal = parseFloat(scrapKg) || 0;
  const liveRejectedPcsVal = parseInt(rejectedPcsInput, 10) || 0;
  const liveGrossCutPcs = Math.round(liveCratesDone * effectiveCutPcs) + liveLooseDone;
  const liveNetCutPcs = Math.max(0, liveGrossCutPcs - liveRejectedPcsVal);

  const handleStartRun = (e: React.FormEvent) => {
    e.preventDefault();
    if (!operatorName.trim()) {
      showToast('error', '⚠️ Mandatory: Cutting Operator Name is required!');
      return;
    }
    if (!selectedPendingJobId) {
      showToast('error', '⚠️ Please select a Slit Rolls Job from queue!');
      return;
    }
    const rollsCount = parseInt(issueRollsQty, 10) || 0;
    if (rollsCount <= 0) {
      showToast('error', '⚠️ Please enter valid rolls quantity to issue!');
      return;
    }

    const job = jobs.find((j) => j.id === selectedPendingJobId);
    if (!job) return;

    // Resolve where available rolls come from (Parent job handles Slitting and holds rolls)
    const rollSourceJob = job.parentJobId ? jobs.find(p => p.id === job.parentJobId) : job;
    const effectiveAvailRolls = (rollSourceJob?.availableRolls !== undefined && rollSourceJob.availableRolls > 0)
      ? rollSourceJob.availableRolls
      : 0;

    if (!rollSourceJob || effectiveAvailRolls < rollsCount) {
      showToast('error', `⚠️ Insufficient slit rolls! Available: ${effectiveAvailRolls} Rolls. Please ensure Slitting is completed first.`);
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

    let updatedJobs: Job[] = [];
    let logMessage = '';

    if (activeRunning && activeRunning.job.id === job.id) {
      // Same-job Top-up
      updatedJobs = jobs.map((j) => {
        let updatedJ = { ...j };
        if (j.id === rollSourceJob.id) {
          updatedJ.availableRolls = (j.availableRolls || 0) - rollsCount;
        }
        if (j.id === job.id) {
          updatedJ.runningBatches = (j.runningBatches || []).map((b) => {
            if (b.batchId !== activeRunning.batch.batchId) return b;
            return {
              ...b,
              issuedQty: (b.issuedQty || 0) + rollsCount
            };
          });
        }
        return updatedJ;
      });
      logMessage = `Cutting Top-up on ${selectedMachine} (+${rollsCount} Rolls Added to Running Batch)`;
      showToast('success', `✅ Top-up Successful! Added ${rollsCount} more rolls to running Job ${job.id} on ${selectedMachine}.`);
    } else {
      // Fresh batch
      const master = getNumberingMaster(state.seriesConfig);
      const batchId = generateCuttingBatchId(job.id, job.runningBatches || [], master);
      const allJobReels = getJobAllReels(job);
      const reelsSummary = getJobReelsSummary(job);
      const slitBatchId = job.runningBatches?.find((b) => b.stage === 'Slitting' || b.machine.startsWith('Slitting'))?.batchId || job.tracedLots?.Slitting || `${job.id}-SLIT-01`;
      const newBatch: RunningBatch = {
        batchId,
        stage: 'Cutting',
        machine: selectedMachine,
        shift,
        startTime: nowTime,
        status: 'Running',
        parentBatchId: slitBatchId,
        parentReelNo: allJobReels[0] || job.reelNo || '',
        reelNo: allJobReels.join(', '),
        reelNumbers: allJobReels,
        reelsSummary,
        gsm: job.gsm,
        issuedQty: rollsCount,
        producedQty: 0,
        worker: operatorName.trim().toUpperCase(),
        helpers: assignedHelpers,
        helperCount: assignedHelpers.length,
        user: currentSupervisor,
        supervisor: currentSupervisor
      };

      updatedJobs = jobs.map((j) => {
        let updatedJ = { ...j };
        if (j.id === rollSourceJob.id) {
          updatedJ.availableRolls = Math.max(0, (j.availableRolls || 0) - rollsCount);
        }
        if (j.id === job.id) {
          updatedJ.tracedLots = { ...(j.tracedLots || {}), Cutting: batchId, Slitting: j.tracedLots?.Slitting || slitBatchId };
          updatedJ.status = 'CUTTING_IN_PROGRESS';
          updatedJ.runningBatches = [...(j.runningBatches || []), newBatch];
        }
        if (job.parentJobId && j.id === job.parentJobId) {
          updatedJ.status = 'CUTTING_IN_PROGRESS';
        }
        return updatedJ;
      });

      logMessage = `Started Cutting on ${selectedMachine} (${rollsCount} Rolls Issued) | Op: ${operatorName.toUpperCase()} | Sup: ${currentSupervisor}`;
      setSelectedActiveBatchId(batchId);
      showToast('success', `✅ Cutting Job ${job.id} Loaded on ${selectedMachine} (${rollsCount} Rolls)!`);
    }

    const newLog = {
      jobId: job.id,
      product: job.product,
      stage: 'Cutting',
      machine: selectedMachine,
      shift,
      action: logMessage,
      worker: operatorName.toUpperCase(),
      user: currentSupervisor,
      startTime: nowTime,
      rawDate: effectiveDate,
      timestamp: new Date().toLocaleString()
    };

    const { floorWorkers, deptWorkers } = autoRegisterWorker(state, operatorName, 'Cutting', selectedMachine, shift);

    onSaveState({
      ...state,
      jobs: updatedJobs,
      floorWorkers,
      deptWorkers,
      logs: [...state.logs, newLog]
    });

    setIssueRollsQty('');
    setSelectedPendingJobId('');
    setLogSheetStartTime('');
  };

  const handleConfirmForwardPartial = () => {
    if (!activeBatchObj) return;
    const qty = parseFloat(forwardQtyInput) || 0;
    if (qty <= 0) {
      showToast('error', '⚠️ Please enter a valid quantity of cut crates to forward!');
      return;
    }

    const { job, batch } = activeBatchObj;
    const forwardedPcs = Math.round(qty * effectiveCutPcs);
    const inputRolls = batch.issuedQty || 0;

    // Physical yield conservation check: configurable from Admin settings
    const maxPcsPerRoll = state.maxPiecesPerSlitRoll || 30000;
    const totalMaxTheoreticalInputPieces = (inputRolls > 0 ? inputRolls : 1) * maxPcsPerRoll;
    const prevProducedPieces = batch.producedPieces || 0;
    const cumulativeOutputPieces = prevProducedPieces + forwardedPcs;
    const cumulativeOutputCrates = (batch.producedQty || 0) + qty;

    if (state.strictAuditRollYield && inputRolls > 0 && cumulativeOutputPieces > totalMaxTheoreticalInputPieces) {
      const estimatedInputCratesEquivalent = Math.ceil(totalMaxTheoreticalInputPieces / effectiveCutPcs);
      setAuditMismatchError({
        outputPcs: cumulativeOutputPieces,
        outputCrates: cumulativeOutputCrates,
        inputPcs: totalMaxTheoreticalInputPieces,
        inputCrates: estimatedInputCratesEquivalent,
        scrapPcs: 0,
        details: `Audit Mismatch: Output quantity (${(cumulativeOutputPieces ?? 0).toLocaleString()} pcs across ${cumulativeOutputCrates} crates) exceeds issued input quantity (${(totalMaxTheoreticalInputPieces ?? 0).toLocaleString()} pcs across ${estimatedInputCratesEquivalent} crates). Entry blocked.`
      });
      return;
    }

    const newLot: WipLot = {
      id: `LOT-CUT-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      jobId: job.id,
      product: job.product,
      stage: 'Cutting',
      producedQty: qty,
      consumedQty: 0,
      remainingQty: qty,
      piecesPerCrate: effectiveCutPcs,
      totalPieces: forwardedPcs,
      producedByOperator: batch.worker || operatorName,
      machine: selectedMachine,
      shift: batch.shift || shift || 'DAY',
      timestamp: new Date().toISOString()
    };

    const updatedJobs = jobs.map((j) => {
      if (j.id !== job.id) return j;
      return {
        ...j,
        pcsPerCrateCutting: effectiveCutPcs,
        availableCuttingCrates: (j.availableCuttingCrates || 0) + qty,
        totalCutPieces: (j.totalCutPieces || 0) + forwardedPcs,
        runningBatches: (j.runningBatches || []).map((b) => {
          if (b.batchId !== batch.batchId) return b;
          return {
            ...b,
            producedQty: (b.producedQty || 0) + qty,
            pcsPerCrate: effectiveCutPcs,
            producedPieces: (b.producedPieces || 0) + forwardedPcs
          };
        })
      };
    });

    const newLog = {
      jobId: job.id,
      product: job.product,
      stage: 'Cutting Forward',
      machine: selectedMachine,
      shift: batch.shift,
      action: `⚡ Partial Forward: ${qty} Cut Crates (= ${forwardedPcs.toLocaleString()} Flat Blanks) forwarded. Created Lot: ${newLot.id}`,
      worker: batch.worker,
      user: 'cut_user',
      rawDate: new Date().toISOString().split('T')[0],
      timestamp: new Date().toLocaleString()
    };

    onSaveState({
      ...state,
      jobs: updatedJobs,
      wipLots: [newLot, ...(state.wipLots || [])],
      logs: [...state.logs, newLog]
    });

    setIsForwardModalOpen(false);
    setForwardQtyInput('');
    showToast('success', `✅ Forwarded ${qty} Cut Crates to Forming Queue! Machine remains RUNNING.`);
  };

  const handleConfirmQuickUnissue = () => {
    if (!activeBatchObj) return;
    const qty = parseInt(unissueQtyInput, 10) || 0;
    if (qty <= 0) {
      showToast('error', '⚠️ Please enter a valid quantity of slit rolls to return!');
      return;
    }

    const { job, batch } = activeBatchObj;
    const curIssued = batch.issuedQty || 0;
    if (qty > curIssued) {
      showToast('error', `⚠️ Cannot un-issue more than currently issued rolls count (${curIssued})!`);
      return;
    }

    const remaining = curIssued - qty;
    const rollSourceId = job.parentJobId || job.id;

    const updatedJobs = jobs.map((j) => {
      let updatedJ = { ...j };
      if (j.id === rollSourceId) {
        updatedJ.availableRolls = (j.availableRolls || 0) + qty;
      }
      if (j.id === job.id) {
        const updatedBatches = (j.runningBatches || [])
          .map((b) => {
            if (b.batchId !== batch.batchId) return b;
            return { ...b, issuedQty: remaining };
          })
          .filter((b) => (b.issuedQty || 0) > 0 || (b.producedQty || 0) > 0);
        updatedJ.runningBatches = updatedBatches;
      }
      return updatedJ;
    });

    const newLog = {
      jobId: job.id,
      product: job.product,
      stage: 'Cutting Un-issue',
      machine: selectedMachine,
      shift: batch.shift,
      action: `↩️ Quick Un-issue: ${qty} Slit Rolls returned to Slitting Stock (Remaining: ${remaining})`,
      worker: batch.worker,
      user: currentSupervisor,
      rawDate: new Date().toISOString().split('T')[0],
      timestamp: new Date().toLocaleString()
    };

    onSaveState({
      ...state,
      jobs: updatedJobs,
      logs: [...state.logs, newLog]
    });

    setIsUnissueModalOpen(false);
    setUnissueQtyInput('');
    if (remaining === 0) {
      setSelectedActiveBatchId('');
    }
    showToast('success', `✅ Returned ${qty} Slit Rolls back to Slitting Stock!`);
  };

  const handleConfirmShiftHandover = (handoverData: {
    relievedByOperator: string;
    nextShift: 'DAY' | 'NIGHT' | string;
    handoverTime: string;
    meterReading?: number;
    sliceProducedQty: number;
    sliceProducedPieces?: number;
    sliceLoosePieces?: number;
    sliceScrapQty: number;
    sliceRejectedPcs?: number;
    helpers?: string[];
    handoverNotes?: string;
  }) => {
    if (!activeBatchObj) return;
    const { job, batch } = activeBatchObj;

    const producedPiecesSlice =
      handoverData.sliceProducedPieces !== undefined
        ? handoverData.sliceProducedPieces
        : Math.max(0, Math.round(handoverData.sliceProducedQty * effectiveCutPcs) + (handoverData.sliceLoosePieces || 0) - (handoverData.sliceRejectedPcs || 0));

    const nextHelpers = handoverData.helpers && handoverData.helpers.length > 0 ? handoverData.helpers : assignedHelpers;

    const newSlice: OperatorRunSlice = {
      sliceId: `SLICE-CUT-${Date.now()}`,
      operator: batch.worker,
      relievedByOperator: handoverData.relievedByOperator,
      shift: batch.shift || 'DAY',
      date: new Date().toISOString().split('T')[0],
      machine: selectedMachine,
      stage: 'Cutting',
      startTime: batch.startTime,
      handoverTime: handoverData.handoverTime,
      startMeterReading: batch.startMeterReading || batch.meterReading,
      endMeterReading: handoverData.meterReading,
      strokeCount: handoverData.meterReading,
      producedQty: handoverData.sliceProducedQty,
      loosePieces: handoverData.sliceLoosePieces || 0,
      producedPieces: producedPiecesSlice,
      scrapQty: handoverData.sliceScrapQty,
      scrapKg: handoverData.sliceScrapQty,
      rejectedPieces: handoverData.sliceRejectedPcs || 0,
      notes: handoverData.handoverNotes || '',
      helpers: batch.helpers || assignedHelpers,
      helperCount: (batch.helpers || assignedHelpers)?.length || 0,
      handoverConfirmed: true
    };

    const handoverRecord: ShiftHandoverRecord = {
      id: `HO-CUT-${Date.now()}`,
      timestamp: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true }),
      date: new Date().toISOString().split('T')[0],
      jobId: job.id,
      batchId: batch.batchId,
      department: 'Cutting',
      machine: selectedMachine,
      outgoingOperator: batch.worker,
      relievedByOperator: handoverData.relievedByOperator,
      currentShift: batch.shift || 'DAY',
      nextShift: handoverData.nextShift,
      meterReading: handoverData.meterReading,
      producedQty: handoverData.sliceProducedQty,
      producedPieces: producedPiecesSlice,
      scrapQty: handoverData.sliceScrapQty,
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
          producedPieces: (b.producedPieces || 0) + producedPiecesSlice,
          scrapKg: (b.scrapKg || 0) + handoverData.sliceScrapQty,
          scrapPcs: (b.scrapPcs || 0) + (handoverData.sliceRejectedPcs || 0),
          rejectedPieces: (b.rejectedPieces || 0) + (handoverData.sliceRejectedPcs || 0),
          loosePieces: 0, // Reset for incoming operator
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
        availableCuttingCrates: (j.availableCuttingCrates || 0) + handoverData.sliceProducedQty,
        totalCutPieces: (j.totalCutPieces || 0) + producedPiecesSlice,
        cuttingScrapKg: (j.cuttingScrapKg || 0) + handoverData.sliceScrapQty,
        cuttingMaterialScrapKg: (j.cuttingMaterialScrapKg || 0) + handoverData.sliceScrapQty,
        cuttingRejectedPcs: (j.cuttingRejectedPcs || 0) + (handoverData.sliceRejectedPcs || 0),
        cuttingScrapPcs: (j.cuttingScrapPcs || 0) + (handoverData.sliceRejectedPcs || 0),
        runningBatches: updatedBatches
      };
    });

    // Update Floor Workers roster if present
    const updatedFloorWorkers = (state.floorWorkers || []).map((w) => {
      if (w.assignedMachine === selectedMachine && w.role === 'OPERATOR') {
        return {
          ...w,
          name: handoverData.relievedByOperator,
          shift: handoverData.nextShift as 'DAY' | 'NIGHT',
          isPresent: true
        };
      }
      return w;
    });

    const handoverLog: LogEntry = {
      jobId: job.id,
      product: job.product,
      stage: 'Cutting',
      machine: selectedMachine,
      shift: handoverData.nextShift,
      action: `🔄 Shift Handover: Operator [${batch.worker}] handed over active run [${batch.batchId}] to [${handoverData.relievedByOperator}] (${handoverData.nextShift})${nextHelpers.length ? ` with ${nextHelpers.length} Helpers (${nextHelpers.join(', ')})` : ''}. Locked slice: ${handoverData.sliceProducedQty} Cut Crates, ${handoverData.sliceLoosePieces || 0} Loose Pcs, ${handoverData.sliceRejectedPcs || 0} Rejected Pcs, ${handoverData.sliceScrapQty}kg Scrap, Meter: ${handoverData.meterReading || 'N/A'}.`,
      worker: handoverData.relievedByOperator,
      user: 'cut_supervisor',
      rawDate: new Date().toISOString().split('T')[0],
      timestamp: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })
    };

    const newAuditLog = logAuditTrail(
      'cut_supervisor',
      'SUB_LOT_HANDOVER',
      'Cutting',
      selectedMachine,
      {
        jobId: job.id,
        batchId: batch.batchId,
        outgoingOperator: batch.worker,
        incomingOperator: handoverData.relievedByOperator,
        sliceProducedQty: handoverData.sliceProducedQty,
        sliceScrapQty: handoverData.sliceScrapQty,
        sliceRejectedPcs: handoverData.sliceRejectedPcs || 0,
        meterReading: handoverData.meterReading
      },
      '21-CFR-P11'
    );

    onSaveState({
      ...state,
      jobs: updatedJobs,
      shiftHandovers: [handoverRecord, ...(state.shiftHandovers || [])],
      floorWorkers: updatedFloorWorkers,
      logs: [handoverLog, ...(state.logs || [])],
      auditLogs: [newAuditLog, ...(state.auditLogs || [])]
    });

    setOutputCrates('');
    setLoosePiecesInput('0');
    setScrapKg('0');
    setOperatorName(handoverData.relievedByOperator);
    setShift(handoverData.nextShift as 'DAY' | 'NIGHT');
    setAssignedHelpers(nextHelpers);
    setIsShiftHandoverModalOpen(false);

    showToast(
      'success',
      `✅ Cutting Shift Handover Done! [${batch.worker}] -> [${handoverData.relievedByOperator}] (${handoverData.nextShift}): ${handoverData.sliceProducedQty} Crates, ${producedPiecesSlice.toLocaleString()} Blanks locked.`
    );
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
      'Cutting',
      selectedMachine,
      shift
    );

    let updatedJobs = jobs;
    let crewLog: LogEntry | null = null;

    if (activeBatchObj) {
      const { job, batch } = activeBatchObj;
      updatedJobs = jobs.map((j) => {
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
        stage: 'Cutting',
        machine: selectedMachine,
        shift: batch.shift,
        action: `👥 Station Crew Assigned: Operator [${operator}] with ${helpers.length} Helpers (${helpers.join(', ')}) on ${selectedMachine} for Batch [${batch.batchId}]`,
        worker: operator,
        user: 'cut_supervisor',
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
  };

  const handleResume = () => {
    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const nowIso = new Date().toISOString();

    let updatedJobs = jobs;
    let newLogs = [...(state.logs || [])];

    if (activeBatchObj) {
      const { job, batch } = activeBatchObj;
      if (batch.status !== 'Running') {
        updatedJobs = jobs.map((j) => {
          if (j.id !== job.id) return j;
          return {
            ...j,
            runningBatches: (j.runningBatches || []).map((b) => {
              if (b.batchId !== batch.batchId) return b;
              return { ...b, status: 'Running', endTime: undefined, holdReason: undefined };
            })
          };
        });

        const newLog = {
          jobId: job.id,
          product: job.product,
          stage: 'Cutting',
          machine: selectedMachine,
          shift: batch.shift,
          action: `▶️ Cutting Run Resumed to RUNNING | Worker: ${batch.worker}`,
          worker: batch.worker,
          user: 'cut_user',
          startTime: nowTime,
          rawDate: new Date().toISOString().split('T')[0],
          timestamp: new Date().toLocaleString()
        };
        newLogs.push(newLog);
      }
    }

    // Always clear any active readyAlerts or incidents for this machine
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

    onSaveState({
      ...state,
      jobs: updatedJobs,
      maintenanceIncidents: updatedIncidents,
      machineReadyAlerts: updatedReadyAlerts,
      logs: newLogs
    });

    showToast('success', `▶️ Machine [${selectedMachine}] resumed and verified cleanly!`);
  };


  const executeFinishJob = (bypassMismatch = false) => {
    try {
      setIsSaving(true);
      if (!activeBatchObj) throw new Error('Select batch to finish!');
      
      const cratesDone = parseFloat(outputCrates) || 0;
      const looseDone = parseInt(loosePiecesInput, 10) || 0;
      const materialScrapKgVal = parseFloat(scrapKg) || 0;
      const rejectedPcsVal = parseInt(rejectedPcsInput, 10) || 0;

      const { job, batch } = activeBatchObj;

      const pendingGlueQty = parseFloat(glueIssueInput) || 0;
      const finalBatchGlueKg = Number(((batch.glueUsageKg || 0) + pendingGlueQty).toFixed(2));
      const finalJobGlueKg = Number(((job.glueUsageKg || 0) + pendingGlueQty).toFixed(2));

      const grossCutPcs = Math.round(cratesDone * effectiveCutPcs) + looseDone;
      const totalCutPcs = Math.max(0, grossCutPcs - rejectedPcsVal);
      const inputRolls = batch.issuedQty || 0;

      const maxPcsPerRoll = state.maxPiecesPerSlitRoll || 30000;
      const totalMaxTheoreticalInputPieces = (inputRolls > 0 ? inputRolls : 1) * Math.max(maxPcsPerRoll, effectiveCutPcs * 10);
      const prevProducedPieces = batch.producedPieces || 0;
      const prevProducedCrates = batch.producedQty || 0;
      const cumulativeOutputPieces = prevProducedPieces + totalCutPcs;
      const cumulativeOutputCrates = prevProducedCrates + cratesDone;

      if (!bypassMismatch && state.strictAuditRollYield && inputRolls > 0 && cumulativeOutputPieces > totalMaxTheoreticalInputPieces) {
        const estimatedInputCratesEquivalent = Math.ceil(totalMaxTheoreticalInputPieces / effectiveCutPcs);
        setAuditMismatchError({
          outputPcs: cumulativeOutputPieces,
          outputCrates: cumulativeOutputCrates,
          inputPcs: totalMaxTheoreticalInputPieces,
          inputCrates: estimatedInputCratesEquivalent,
          scrapPcs: rejectedPcsVal,
          details: `Audit Mismatch: Output quantity (${(cumulativeOutputPieces ?? 0).toLocaleString()} pcs across ${cumulativeOutputCrates} crates) exceeds issued input quantity (${(totalMaxTheoreticalInputPieces ?? 0).toLocaleString()} pcs across ${estimatedInputCratesEquivalent} crates). Entry blocked.`
        });
        setIsSaving(false);
        return;
      }

      const effectiveStopTime = showManualStopTimeOverride && logSheetStopTime.trim() ? logSheetStopTime.trim() : new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const stopTime = effectiveStopTime;
      const brandToDeduct = job.targetGlueBrand || 'Pidilite W-10 (Food Grade Adhesive)';

      const updatedJobs = jobs.map((j) => {
        if (j.id !== job.id) return j;
        const updatedBatches = (j.runningBatches || []).map((b) => {
          if (b.batchId !== batch.batchId) return b;
          const finalSlices = [...(b.slices || [])];
          finalSlices.push({
            sliceId: `SLC-${Date.now()}-${finalSlices.length + 1}`,
            operator: b.worker,
            shift: b.shift || 'DAY',
            date: new Date().toISOString().split('T')[0],
            machine: b.machine,
            stage: 'Cutting',
            startTime: finalSlices.length > 0 ? finalSlices[finalSlices.length - 1].handoverTime : b.startTime,
            handoverTime: stopTime,
            producedQty: cratesDone,
            producedPieces: totalCutPcs,
            grossPieces: grossCutPcs,
            scrapQty: materialScrapKgVal,
            scrapKg: materialScrapKgVal,
            scrapPcs: rejectedPcsVal,
            cuttingMaterialScrapKg: materialScrapKgVal,
            rejectedPieces: rejectedPcsVal,
            pcsPerKg: effectivePcsPerKg,
            helpers: b.helpers,
            notes: finalSlices.length > 0 ? 'Incoming Shift Final Completion' : 'Single Shift Run Completion'
          });
          return {
            ...b,
            status: 'Completed',
            endTime: stopTime,
            producedQty: (b.producedQty || 0) + cratesDone,
            pcsPerCrate: effectiveCutPcs,
            producedPieces: (b.producedPieces || 0) + totalCutPcs,
            grossPieces: (b.grossPieces || 0) + grossCutPcs,
            loosePieces: looseDone,
            scrapKg: (b.scrapKg || 0) + materialScrapKgVal,
            cuttingMaterialScrapKg: (b.cuttingMaterialScrapKg || 0) + materialScrapKgVal,
            scrapPcs: (b.scrapPcs || 0) + rejectedPcsVal,
            rejectedPieces: (b.rejectedPieces || 0) + rejectedPcsVal,
            pcsPerKg: effectivePcsPerKg,
            glueBrand: brandToDeduct,
            glueUsageKg: finalBatchGlueKg,
            slices: finalSlices
          };
        });

        const hasOtherCuttingRunning = updatedBatches.some(
          (b) => (b.stage === 'Cutting' || b.machine?.startsWith('Cutting')) && (b.status === 'Running' || b.status === 'Held')
        );
        const remainingAvailRolls = j.availableRolls || 0;
        const isJobCuttingDone = !hasOtherCuttingRunning && remainingAvailRolls <= 0;

        return {
          ...j,
          pcsPerCrateCutting: effectiveCutPcs,
          availableCuttingCrates: (j.availableCuttingCrates || 0) + cratesDone,
          totalCutPieces: (j.totalCutPieces || 0) + totalCutPcs,
          cuttingLoosePcs: (j.cuttingLoosePcs || 0) + looseDone,
          cuttingScrapKg: (j.cuttingScrapKg || 0) + materialScrapKgVal,
          cuttingMaterialScrapKg: (j.cuttingMaterialScrapKg || 0) + materialScrapKgVal,
          cuttingRejectedPcs: (j.cuttingRejectedPcs || 0) + rejectedPcsVal,
          cuttingScrapPcs: (j.cuttingScrapPcs || 0) + rejectedPcsVal,
          cuttingPcsPerKg: effectivePcsPerKg,
          glueUsageKg: finalJobGlueKg,
          glueBrand: brandToDeduct,
          status: isJobCuttingDone ? 'CUTTING_COMPLETED' : 'CUTTING_IN_PROGRESS',
          stage: isJobCuttingDone ? 'Cutting Completed' : (j.stage || 'Cutting'),
          runningBatches: updatedBatches
        };
      });

      const now = new Date();
      const dateStr = now.toISOString().split('T')[0];
      const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

      let glueDeductedMsg = '';
      let remainingToDeduct = pendingGlueQty;
      const updatedRequisitions = (state.materialRequisitions || []).map((req) => {
        if (
          remainingToDeduct > 0 &&
          ((req.itemName && req.itemName.toLowerCase().includes('glue')) ||
            (req.itemCategory && req.itemCategory.toLowerCase().includes('adhesive'))) &&
          (req.status === 'RECEIVED' || req.status === 'ACKNOWLEDGED') &&
          (req.receivedQty || 0) > 0
        ) {
          const deduct = Math.min(remainingToDeduct, req.receivedQty || 0);
          remainingToDeduct -= deduct;
          glueDeductedMsg = ` (Deducted ${deduct} KG from Warehouse Stock ${req.id})`;
          return {
            ...req,
            receivedQty: Number(((req.receivedQty || 0) - deduct).toFixed(2))
          };
        }
        return req;
      });

      let nextGlueLogs = [...(state.glueUsageLogs || [])];
      if (pendingGlueQty > 0) {
        const newGlueEntry: GlueUsageEntry = {
          id: `GLUE-${Date.now()}`,
          date: dateStr,
          time: timeStr,
          shift: batch.shift || shift,
          machine: selectedMachine,
          stage: 'Cutting',
          jobId: job.id,
          batchId: batch.batchId,
          product: job.product,
          glueBrand: brandToDeduct,
          quantityKg: pendingGlueQty,
          operator: batch.worker || operatorName,
          user: 'cut_user',
          createdAt: now.toISOString()
        };
        nextGlueLogs = [newGlueEntry, ...nextGlueLogs];
      }

      const finishedLot: WipLot = {
        id: `LOT-CUT-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        jobId: job.id,
        product: job.product,
        stage: 'Cutting',
        producedQty: cratesDone,
        consumedQty: 0,
        remainingQty: cratesDone,
        piecesPerCrate: effectiveCutPcs,
        totalPieces: totalCutPcs,
        producedByOperator: batch.worker || operatorName || 'UNKNOWN',
        machine: selectedMachine,
        shift: batch.shift || shift,
        timestamp: new Date().toISOString()
      };

      const nextWipLots = cratesDone > 0 
        ? [finishedLot, ...(state.wipLots || [])]
        : (state.wipLots || []);

      const newLog = {
        jobId: job.id,
        product: job.product,
        stage: 'Cutting',
        machine: selectedMachine,
        shift: batch.shift,
        action: `⏹️ Finished Cutting Batch ${batch.batchId} (${cratesDone} Crates + ${looseDone} Loose = ${grossCutPcs.toLocaleString()} Gross - ${rejectedPcsVal.toLocaleString()} Rejected Pcs = ${totalCutPcs.toLocaleString()} Net Passed Cut Blanks | Extra Paper Scrap: ${materialScrapKgVal} KG [Added separately to scrap, not minus from pieces])${finalBatchGlueKg > 0 ? ` | Adhesive Glue: ${finalBatchGlueKg} KG of ${brandToDeduct}${glueDeductedMsg}` : ''}`,
        worker: batch.worker,
        user: currentSupervisor,
        startTime: batch.startTime,
        endTime: stopTime,
        rawDate: dateStr,
        timestamp: now.toLocaleString()
      };

      onSaveState({
        ...state,
        jobs: updatedJobs,
        glueUsageLogs: nextGlueLogs,
        materialRequisitions: updatedRequisitions,
        wipLots: nextWipLots,
        logs: [...state.logs, newLog]
      });

      setOutputCrates('');
      setLoosePiecesInput('0');
      setPcsPerCrateOverride('');
      setScrapKg('0');
      setRejectedPcsInput('');
      setPcsPerKgInput('');
      setActualGlueConsumed('');
      setGlueIssueInput('');
      setGlueSuccessMsg('');
      setLogSheetStopTime('');
      setShowManualTimeOverride(false);
      setShowManualStopTimeOverride(false);
      setSelectedActiveBatchId('');
      setSelectedPendingJobId('');
      showToast('success', `✅ Cutting Run Finished! ${totalCutPcs.toLocaleString()} Net Flat Blanks (${cratesDone} Crates) added to inventory.`);
    } catch (err: any) {
      console.error("Database Save Failed:", err);
      showToast('error', `⚠️ Save Failed: ${err.message}. Please retry.`);
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmSurplusDistribution = () => {
    if (!activeBatchObj || !surplusData) return;
    
    const cratesDone = parseFloat(outputCrates) || 0;
    const looseDone = parseInt(loosePiecesInput, 10) || 0;
    const materialScrapKgVal = parseFloat(scrapKg) || 0;
    const rejectedPcsVal = parseInt(rejectedPcsInput, 10) || 0;
    
    const { job, batch } = activeBatchObj;
    
    const pendingGlueQty = parseFloat(glueIssueInput) || 0;
    const finalBatchGlueKg = Number(((batch.glueUsageKg || 0) + pendingGlueQty).toFixed(2));
    const finalJobGlueKg = Number(((job.glueUsageKg || 0) + pendingGlueQty).toFixed(2));
    
    const grossCutPcs = Math.round(cratesDone * effectiveCutPcs) + looseDone;
    const totalCutPcs = Math.max(0, grossCutPcs - rejectedPcsVal);
    const stopTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const brandToDeduct = job.targetGlueBrand || 'Pidilite W-10 (Food Grade Adhesive)';
    
    const now = new Date();
    const dateStr = now.toISOString().split('T')[0];
    const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    // Determine quantities based on allocation strategy
    let currentJobCratesDelta = cratesDone;
    let currentJobPcsDelta = totalCutPcs;
    let transferWipLots: WipLot[] = [];
    let extraNotes = '';

    if (selectedSurplusOption === 'next_customer' && targetNextJobId) {
      // Transfer surplus to next customer's job
      const surplusCratesToTransfer = Math.floor(surplusData.surplusPcs / effectiveCutPcs);
      const surplusPcsToTransfer = surplusCratesToTransfer * effectiveCutPcs;
      
      if (surplusCratesToTransfer > 0) {
        currentJobCratesDelta = Math.max(0, cratesDone - surplusCratesToTransfer);
        currentJobPcsDelta = Math.max(0, totalCutPcs - surplusPcsToTransfer);
        
        // Create WIP lot directly assigned to targetNextJobId
        const transferLot: WipLot = {
          id: `LOT-CUT-XFER-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          jobId: targetNextJobId,
          product: job.product,
          stage: 'Cutting',
          producedQty: surplusCratesToTransfer,
          consumedQty: 0,
          remainingQty: surplusCratesToTransfer,
          piecesPerCrate: effectiveCutPcs,
          totalPieces: surplusPcsToTransfer,
          producedByOperator: batch.worker || operatorName || 'UNKNOWN',
          machine: selectedMachine,
          shift: batch.shift || shift,
          timestamp: new Date().toISOString(),
          sourceOperator: batch.worker || operatorName,
          sourceLotId: batch.batchId
        };
        transferWipLots.push(transferLot);
        extraNotes = ` | Allocated ${surplusCratesToTransfer} Crates (${surplusPcsToTransfer.toLocaleString()} Pcs) to sibling Job [${targetNextJobId}]`;
      }
    } else if (selectedSurplusOption === 'buffer') {
      // Transfer surplus to Buffer Stock
      const surplusCratesToTransfer = Math.floor(surplusData.surplusPcs / effectiveCutPcs);
      const surplusPcsToTransfer = surplusCratesToTransfer * effectiveCutPcs;
      
      if (surplusCratesToTransfer > 0) {
        currentJobCratesDelta = Math.max(0, cratesDone - surplusCratesToTransfer);
        currentJobPcsDelta = Math.max(0, totalCutPcs - surplusPcsToTransfer);
        
        // Create WIP lot assigned to BUFFER-STOCK
        const bufferLot: WipLot = {
          id: `LOT-CUT-BUFFER-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          jobId: `BUFFER-${job.product.toUpperCase()}`,
          product: job.product,
          stage: 'Cutting',
          producedQty: surplusCratesToTransfer,
          consumedQty: 0,
          remainingQty: surplusCratesToTransfer,
          piecesPerCrate: effectiveCutPcs,
          totalPieces: surplusPcsToTransfer,
          producedByOperator: batch.worker || operatorName || 'UNKNOWN',
          machine: selectedMachine,
          shift: batch.shift || shift,
          timestamp: new Date().toISOString(),
          sourceOperator: batch.worker || operatorName,
          sourceLotId: batch.batchId
        };
        transferWipLots.push(bufferLot);
        extraNotes = ` | Allocated ${surplusCratesToTransfer} Crates (${surplusPcsToTransfer.toLocaleString()} Pcs) to Buffer Stock [BUFFER-${job.product.toUpperCase()}]`;
      }
    }

    // Now update jobs
    const updatedJobs = jobs.map((j) => {
      let updatedJ = { ...j };
      
      if (j.id === job.id) {
        updatedJ.pcsPerCrateCutting = effectiveCutPcs;
        updatedJ.availableCuttingCrates = (j.availableCuttingCrates || 0) + currentJobCratesDelta;
        updatedJ.totalCutPieces = (j.totalCutPieces || 0) + currentJobPcsDelta;
        updatedJ.cuttingLoosePcs = (j.cuttingLoosePcs || 0) + looseDone;
        updatedJ.cuttingScrapKg = (j.cuttingScrapKg || 0) + materialScrapKgVal;
        updatedJ.cuttingMaterialScrapKg = (j.cuttingMaterialScrapKg || 0) + materialScrapKgVal;
        updatedJ.cuttingRejectedPcs = (j.cuttingRejectedPcs || 0) + rejectedPcsVal;
        updatedJ.cuttingScrapPcs = (j.cuttingScrapPcs || 0) + rejectedPcsVal;
        updatedJ.cuttingPcsPerKg = effectivePcsPerKg;
        updatedJ.glueUsageKg = finalJobGlueKg;
        updatedJ.glueBrand = brandToDeduct;
        updatedJ.runningBatches = (j.runningBatches || []).map((b) => {
          if (b.batchId !== batch.batchId) return b;
          const finalSlices = [...(b.slices || [])];
          finalSlices.push({
            sliceId: `SLC-${Date.now()}-${finalSlices.length + 1}`,
            operator: b.worker,
            shift: b.shift || 'DAY',
            date: new Date().toISOString().split('T')[0],
            machine: b.machine,
            stage: 'Cutting',
            startTime: finalSlices.length > 0 ? finalSlices[finalSlices.length - 1].handoverTime : b.startTime,
            handoverTime: stopTime,
            producedQty: cratesDone,
            producedPieces: totalCutPcs,
            grossPieces: grossCutPcs,
            scrapQty: materialScrapKgVal,
            scrapKg: materialScrapKgVal,
            scrapPcs: rejectedPcsVal,
            cuttingMaterialScrapKg: materialScrapKgVal,
            rejectedPieces: rejectedPcsVal,
            pcsPerKg: effectivePcsPerKg,
            helpers: b.helpers,
            notes: `Surplus allocated: ${selectedSurplusOption}`
          });
          return {
            ...b,
            status: 'Completed',
            endTime: stopTime,
            producedQty: (b.producedQty || 0) + cratesDone,
            pcsPerCrate: effectiveCutPcs,
            producedPieces: (b.producedPieces || 0) + totalCutPcs,
            grossPieces: (b.grossPieces || 0) + grossCutPcs,
            loosePieces: looseDone,
            scrapKg: (b.scrapKg || 0) + materialScrapKgVal,
            cuttingMaterialScrapKg: (b.cuttingMaterialScrapKg || 0) + materialScrapKgVal,
            scrapPcs: (b.scrapPcs || 0) + rejectedPcsVal,
            rejectedPieces: (b.rejectedPieces || 0) + rejectedPcsVal,
            pcsPerKg: effectivePcsPerKg,
            glueBrand: brandToDeduct,
            glueUsageKg: finalBatchGlueKg,
            slices: finalSlices
          };
        });
        const hasOtherCuttingRunning = (updatedJ.runningBatches || []).some(
          (b) => (b.stage === 'Cutting' || b.machine?.startsWith('Cutting')) && (b.status === 'Running' || b.status === 'Held')
        );
        const remainingAvailRolls = updatedJ.availableRolls || 0;
        if (!hasOtherCuttingRunning && remainingAvailRolls <= 0) {
          updatedJ.status = 'CUTTING_COMPLETED';
          updatedJ.stage = 'Cutting Completed';
        }
      }

      // If we transferred to a sibling job, credit its available cutting crates directly
      if (selectedSurplusOption === 'next_customer' && j.id === targetNextJobId) {
        const surplusCratesToTransfer = Math.floor(surplusData.surplusPcs / effectiveCutPcs);
        const surplusPcsToTransfer = surplusCratesToTransfer * effectiveCutPcs;
        updatedJ.availableCuttingCrates = (j.availableCuttingCrates || 0) + surplusCratesToTransfer;
        updatedJ.totalCutPieces = (j.totalCutPieces || 0) + surplusPcsToTransfer;
      }

      return updatedJ;
    });

    // Create current job's WIP lot
    let nextWipLots = [...(state.wipLots || [])];
    if (currentJobCratesDelta > 0) {
      const finishedLot: WipLot = {
        id: `LOT-CUT-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        jobId: job.id,
        product: job.product,
        stage: 'Cutting',
        producedQty: currentJobCratesDelta,
        consumedQty: 0,
        remainingQty: currentJobCratesDelta,
        piecesPerCrate: effectiveCutPcs,
        totalPieces: currentJobPcsDelta,
        producedByOperator: batch.worker || operatorName || 'UNKNOWN',
        machine: selectedMachine,
        shift: batch.shift || shift,
        timestamp: new Date().toISOString()
      };
      nextWipLots = [finishedLot, ...nextWipLots];
    }

    // Add transfer/buffer lots
    if (transferWipLots.length > 0) {
      nextWipLots = [...transferWipLots, ...nextWipLots];
    }

    // Warehouse stock deductions
    let glueDeductedMsg = '';
    let remainingToDeduct = pendingGlueQty;
    const updatedRequisitions = (state.materialRequisitions || []).map((req) => {
      if (
        remainingToDeduct > 0 &&
        ((req.itemName && req.itemName.toLowerCase().includes('glue')) ||
          (req.itemCategory && req.itemCategory.toLowerCase().includes('adhesive'))) &&
        (req.status === 'RECEIVED' || req.status === 'ACKNOWLEDGED') &&
        (req.receivedQty || 0) > 0
      ) {
        const deduct = Math.min(remainingToDeduct, req.receivedQty || 0);
        remainingToDeduct -= deduct;
        glueDeductedMsg = ` (Deducted ${deduct} KG from Warehouse Stock ${req.id})`;
        return {
          ...req,
          receivedQty: Number(((req.receivedQty || 0) - deduct).toFixed(2))
        };
      }
      return req;
    });

    let nextGlueLogs = [...(state.glueUsageLogs || [])];
    if (pendingGlueQty > 0) {
      const newGlueEntry: GlueUsageEntry = {
        id: `GLUE-${Date.now()}`,
        date: dateStr,
        time: timeStr,
        shift: batch.shift || shift,
        machine: selectedMachine,
        stage: 'Cutting',
        jobId: job.id,
        batchId: batch.batchId,
        product: job.product,
        glueBrand: brandToDeduct,
        quantityKg: pendingGlueQty,
        operator: batch.worker || operatorName,
        user: 'cut_user',
        createdAt: now.toISOString()
      };
      nextGlueLogs = [newGlueEntry, ...nextGlueLogs];
    }

    const newLog = {
      jobId: job.id,
      product: job.product,
      stage: 'Cutting',
      machine: selectedMachine,
      shift: batch.shift,
      action: `⏹️ Finished Cutting Batch ${batch.batchId} with Surplus Allocation. Total: ${totalCutPcs} Pcs | Current job got: ${currentJobCratesDelta} Crates (${currentJobPcsDelta} Pcs)${extraNotes}`,
      worker: batch.worker,
      user: 'cut_user',
      startTime: batch.startTime,
      endTime: stopTime,
      rawDate: dateStr,
      timestamp: now.toLocaleString()
    };

    onSaveState({
      ...state,
      jobs: updatedJobs,
      glueUsageLogs: nextGlueLogs,
      materialRequisitions: updatedRequisitions,
      wipLots: nextWipLots,
      logs: [...state.logs, newLog]
    });

    // Reset fields
    setOutputCrates('');
    setLoosePiecesInput('0');
    setPcsPerCrateOverride('');
    setScrapKg('0');
    setRejectedPcsInput('');
    setPcsPerKgInput('');
    setActualGlueConsumed('');
    setGlueIssueInput('');
    setGlueSuccessMsg('');
    setSelectedActiveBatchId('');
    setSelectedPendingJobId('');
    setShowSurplusModal(false);
    setSurplusData(null);
    showToast('success', `✅ Surplus Run Finished! Total: ${totalCutPcs.toLocaleString()} Pcs (${currentJobCratesDelta} Crates assigned to current job).`);
  };

  const handleFinish = () => {
    try {
      if (!activeBatchObj) {
        showToast('error', '⚠️ Select an active cutting batch to finish!');
        return;
      }
      
      // VALIDATIONS
      if (!activeBatchObj.batch.worker) {
        showToast('error', '⚠️ Cannot finish job: Operator Name is required.');
        return;
      }
      
      const cratesDone = parseFloat(outputCrates) || 0;
      const looseDone = parseInt(loosePiecesInput, 10) || 0;
      const rejectedPcsVal = parseInt(rejectedPcsInput, 10) || 0;
      
      if (cratesDone <= 0 && looseDone <= 0) {
        showToast('error', '⚠️ Cannot finish job: Please enter Actual Sheets Cut (Crates or Loose pieces).');
        return;
      }
      
      if (scrapKg.trim() === '' || isNaN(parseFloat(scrapKg))) {
        showToast('error', '⚠️ Cannot finish job: Cutting Skeleton Scrap (KG) is required or invalid.');
        return;
      }

      // Check for Option B Surplus (Target over-cutting)
      const { job } = activeBatchObj;
      const grossCutPcs = Math.round(cratesDone * effectiveCutPcs) + looseDone;
      const totalCutPcs = Math.max(0, grossCutPcs - rejectedPcsVal);
      const prevTotalCut = job.totalCutPieces || 0;
      const cumulativeOutputPieces = prevTotalCut + totalCutPcs;
      const targetQty = job.targetQuantity || 0;

      if (job.parentJobId && targetQty > 0 && cumulativeOutputPieces > targetQty) {
        const surplusPcs = cumulativeOutputPieces - targetQty;
        const surplusCrates = Number((surplusPcs / effectiveCutPcs).toFixed(1));
        
        // Find other child jobs of the same parent
        const siblingJobs = jobs.filter(j => j.parentJobId === job.parentJobId && j.id !== job.id);
        const firstSiblingId = siblingJobs[0]?.id || '';

        setSurplusData({
          surplusPcs,
          surplusCrates,
          childJobId: job.id,
          parentJobId: job.parentJobId,
          targetQty,
          cumulativeOutputPieces
        });
        setSelectedSurplusOption('current_customer');
        setTargetNextJobId(firstSiblingId);
        setShowSurplusModal(true);
        return; // Pause execution, show modal
      }

      executeFinishJob();
    } catch (err: any) {
      console.error("Error finishing cutting batch:", err);
      showToast('error', `⚠️ Error finishing run: ${err.message}`);
    }
  };

  const handleConfirmCancelRun = () => {
    if (!activeBatchObj) return;
    const { job, batch } = activeBatchObj;
    const rollsToReturn = batch.issuedQty || 0;
    const rollSourceId = job.parentJobId || job.id;

    const updatedJobs = jobs.map((j) => {
      let updatedJ = { ...j };
      if (j.id === rollSourceId) {
        updatedJ.availableRolls = (j.availableRolls || 0) + rollsToReturn;
      }
      if (j.id === job.id) {
        updatedJ.runningBatches = (j.runningBatches || []).filter((b) => b.batchId !== batch.batchId);
      }
      return updatedJ;
    });

    const newLog: LogEntry = {
      jobId: job.id,
      product: job.product,
      stage: 'Cutting Cancelled',
      machine: selectedMachine,
      shift: batch.shift || 'DAY',
      action: `❌ Cutting Run Cancelled: Batch ${batch.batchId} deleted, ${rollsToReturn} slit rolls returned to stock.`,
      worker: batch.worker || operatorName,
      user: currentUser?.username || 'cut_user',
      rawDate: new Date().toISOString().split('T')[0],
      timestamp: new Date().toLocaleString()
    };

    onSaveState({
      ...state,
      jobs: updatedJobs,
      logs: [...state.logs, newLog]
    });

    setIsCancelConfirmOpen(false);
    setSelectedActiveBatchId('');
    setOutputCrates('');
    setLoosePiecesInput('');
    setRejectedPcsInput('');
    setScrapKg('');
    setGlueIssueInput('');
    showToast('success', `✅ Cutting run #${batch.batchId} cancelled. ${rollsToReturn} slit rolls returned to stock.`);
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
          <div className="w-8 h-8 rounded-lg bg-blue-100 text-blue-700 flex items-center justify-center font-bold">
            <Scissors className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-extrabold text-[#1a365d] uppercase tracking-wide m-0">
              2. Cutting Desk (Slit Rolls to Cut Pieces)
            </h3>
            <p className="text-[11px] text-slate-500 m-0">
              Machine Floor Station Grid, Slit Roll Issuance & Cutting Runs
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setIsGlueModalOpen(true)}
            className="flex items-center gap-1.5 text-xs font-bold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-300 px-3 py-1.5 rounded-lg transition cursor-pointer shadow-2xs"
            title="Record Glue Usage"
          >
            <Droplets className="w-4 h-4 text-teal-600" />
            <span>💧 Adhesive Glue (Glue Tracker)</span>
          </button>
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
            <Scissors className="w-4 h-4 text-blue-600" />
            Select Cutting Machine:
          </label>
          <span className="text-[11px] font-bold text-slate-500">
            Click any machine card to operate its template
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-2 gap-3">
          {(state.machinesMaster?.['Cutting'] || ['Cutting-1', 'Cutting-2']).map((mName) => {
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
                      : 'border-blue-600 bg-blue-50/70 ring-2 ring-blue-500/40 shadow-sm'
                    : isUnderRepair
                    ? 'border-amber-300 bg-amber-50/40 hover:bg-amber-50'
                    : isOpenDown
                    ? 'border-red-300 bg-red-50/40 hover:bg-red-50'
                    : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between mb-2">
                  <span className={`font-extrabold text-sm ${isSelected ? 'text-blue-900' : 'text-slate-800'}`}>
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
                    <div className="text-slate-600 font-semibold truncate">{mActiveBatch.job.product} ({mActiveBatch.job.paperBrand || 'ITC'})</div>
                    <div className="text-blue-700 font-bold">
                      {mActiveBatch.batch.issuedQty} Rolls Issued | Worker: {mActiveBatch.batch.worker}
                    </div>
                  </div>
                ) : !isUnderRepair && !isOpenDown ? (
                  <div className="text-xs text-slate-400 italic py-1">Ready for next cutting batch</div>
                ) : null}

                {isSelected && (
                  <div className="mt-2 pt-1 border-t border-blue-200/80 flex items-center justify-between text-[10px] font-extrabold text-blue-700">
                    <span>Active Screen</span>
                    <Check className="w-3.5 h-3.5 text-blue-700" />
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
            <Layers className="w-4 h-4 text-blue-600" />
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

            <div className="p-4 bg-gradient-to-br from-slate-50 to-blue-50/40 border border-slate-200 rounded-xl space-y-2.5 text-xs shadow-2xs">
              <div className="flex items-center justify-between border-b border-slate-200/80 pb-2 flex-wrap gap-2">
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">Active Job:</span>
                  <span className="font-extrabold text-sm text-blue-950">
                    {activeBatchObj.job.id} — <span className="text-slate-800">{activeBatchObj.job.product}</span>
                  </span>
                  <div className="flex items-center gap-2 mt-1 text-[11px] text-slate-600 font-medium">
                    <span>Layers: <b className="text-slate-800">{activeBatchObj.job.targetLayers || 'N/A'}</b></span>
                    <span>GSM: <b className="text-slate-800">{activeBatchObj.job.targetGsm || activeBatchObj.job.gsm || 'N/A'}</b></span>
                  </div>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  {(() => {
                    const activeJobReels = getJobAllReels(activeBatchObj.job);
                    return (
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[10px] uppercase font-bold text-slate-500">Jumbo Reels ({activeJobReels.length}):</span>
                        {activeJobReels.map((r, idx) => (
                          <span
                            key={idx}
                            className="font-mono text-xs bg-blue-100 text-blue-900 px-2 py-0.5 rounded font-bold border border-blue-200"
                            title={`Jumbo Reel #${idx + 1}`}
                          >
                            {r}
                          </span>
                        ))}
                      </div>
                    );
                  })()}
                  <span className="text-xs bg-amber-100 text-amber-900 px-2 py-0.5 rounded font-bold border border-amber-200">
                    {activeBatchObj.job.gsm || activeBatchObj.job.targetGsm || '-'}
                  </span>
                  <span className="text-xs bg-slate-100 text-slate-800 px-2 py-0.5 rounded font-bold border border-slate-200">
                    {activeBatchObj.job.paperBrand || 'ITC'}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-slate-700 bg-white/80 p-2.5 rounded-lg border border-slate-200">
                <div>
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] text-slate-400 uppercase font-bold block">Operator:</span>
                    <button
                      type="button"
                      onClick={() => setIsCrewModalOpen(true)}
                      className="text-[10px] text-blue-600 hover:text-blue-800 font-extrabold flex items-center gap-0.5 cursor-pointer"
                      title="Change / Assign Crew & Helper"
                    >
                      <Users className="w-3 h-3" /> Change Crew
                    </button>
                  </div>
                  <b>{activeBatchObj.batch.worker}</b> ({activeBatchObj.batch.shift || 'DAY'})
                  <div className="mt-1">
                    <span className="inline-flex items-center gap-1 text-[10px] font-extrabold bg-amber-50 text-amber-950 border border-amber-300 px-1.5 py-0.5 rounded">
                      🤝 {activeBatchObj.batch.helpers && activeBatchObj.batch.helpers.length > 0
                        ? `${activeBatchObj.batch.helpers.length} Helpers (${activeBatchObj.batch.helpers.join(', ')})`
                        : assignedHelpers.length > 0
                        ? `${assignedHelpers.length} Helpers (${assignedHelpers.join(', ')})`
                        : 'No Helpers Assigned'}
                    </span>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] text-slate-400 uppercase font-bold block">Adhesive Glue:</span>
                    <button
                      type="button"
                      onClick={() => setIsGlueModalOpen(true)}
                      className="text-[10px] text-teal-600 hover:text-teal-800 font-extrabold flex items-center gap-0.5 cursor-pointer"
                      title="Record Glue Usage"
                    >
                      <Droplets className="w-3 h-3" /> + Record
                    </button>
                  </div>
                  <div className="text-xs font-bold text-teal-950 flex items-center gap-1">
                    <Droplets className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                    <span className="truncate">
                      {activeBatchObj.batch.glueBrand
                        ? `${activeBatchObj.batch.glueBrand} (${activeBatchObj.batch.glueUsageKg || 0} KG)`
                        : 'No Glue Logged'}
                    </span>
                  </div>
                  <span className="text-[10px] text-slate-500 block mt-0.5">
                    {state.glueUsageLogs && state.glueUsageLogs.filter((l) => l.machine === selectedMachine).length > 0
                      ? `${state.glueUsageLogs.filter((l) => l.machine === selectedMachine).length} entries logged on ${selectedMachine}`
                      : 'Click + Record to record drum'}
                  </span>
                </div>

                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">Start Time & Input:</span>
                  <b>{activeBatchObj.batch.startTime || '-'}</b>
                  <div className="text-xs font-bold text-blue-700 mt-0.5">
                    Issued: {activeBatchObj.batch.issuedQty} Rolls
                  </div>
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
                  <div className="text-[10px] text-slate-500 mt-0.5 font-mono">
                    ID: {activeBatchObj.batch.batchId}
                  </div>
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

              {/* Expandable active run winding stack layout */}
              <div className="border border-slate-200 rounded-xl bg-white p-3">
                <button
                  type="button"
                  onClick={() => setShowActiveWindingSequence(!showActiveWindingSequence)}
                  className="w-full flex items-center justify-between text-slate-800 font-extrabold text-xs uppercase hover:text-indigo-700 transition cursor-pointer"
                >
                  <div className="flex items-center gap-1.5">
                    <Layers className="w-4 h-4 text-indigo-600" />
                    <span>View Stacking & Winding Sequence ({activeBatchObj.job.targetLayers || 9} Layers)</span>
                  </div>
                  {showActiveWindingSequence ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </button>
                {showActiveWindingSequence && (
                  <div className="mt-3 border-t border-slate-100 pt-3">
                    {renderWindingSequence(activeBatchObj.job)}
                  </div>
                )}
              </div>
            </div>

            {/* Crate Capacity & Piece Calculator Banner */}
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
                    value={pcsPerCrateOverride !== '' ? pcsPerCrateOverride : standardCutPcs}
                    onChange={(e) => handlePcsPerCrateChange(e.target.value)}
                    className="w-24 px-2 py-1 bg-white border border-amber-300 rounded text-xs font-black text-slate-800 outline-none text-right"
                    title="Job-level override: Change pieces per crate for this cutting job"
                  />
                  <span className="text-[10px] text-amber-900 font-extrabold bg-amber-200/80 px-2 py-0.5 rounded">
                    Flat Blanks
                  </span>
                </div>
              </div>

              {/* Live pieces calculation preview */}
              {outputCrates && (parseFloat(outputCrates) || 0) > 0 && (
                <div className="bg-white/95 border border-amber-300 px-3 py-2 rounded-lg flex items-center justify-between flex-wrap gap-2 text-xs">
                  <div className="font-bold text-slate-700">
                    Current Shift Output: <span className="text-emerald-700 font-black">{outputCrates} Crates</span> × {(effectiveCutPcs ?? 0).toLocaleString()} Pcs
                    {parseInt(loosePiecesInput, 10) > 0 && <span> + {loosePiecesInput} Loose</span>}
                  </div>
                  <div className="text-amber-950 font-black bg-amber-100 px-2.5 py-1 rounded-md text-xs border border-amber-300">
                    = {(Math.round((parseFloat(outputCrates) || 0) * effectiveCutPcs) + (parseInt(loosePiecesInput, 10) || 0)).toLocaleString()} Flat Blanks
                  </div>
                </div>
              )}
            </div>

            {/* Shift Handover Guidance Notice if batch was relieved */}
            {activeBatchObj?.batch && (activeBatchObj.batch.producedQty || 0) > 0 && (
              <div className="bg-blue-50 border border-blue-200 p-3.5 rounded-xl space-y-1.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-black text-blue-950 flex items-center gap-1.5">
                    <RotateCcw className="w-4 h-4 text-blue-600 animate-spin-slow" />
                    <span>Active Shift Handover on this Continuous Batch</span>
                  </span>
                  <span className="text-[10px] font-extrabold bg-blue-600 text-white px-2 py-0.5 rounded">
                    Prior Output Locked: {activeBatchObj.batch.producedQty} Crates
                  </span>
                </div>
                <p className="text-blue-900 text-[11px] m-0 leading-relaxed">
                  👉 <b>Enter ONLY the new crates produced in YOUR current shift below.</b> Do not add the previous {activeBatchObj.batch.producedQty} crates. The system automatically calculates total batch output: <b>{activeBatchObj.batch.producedQty} + {parseFloat(outputCrates) || 0} = {((activeBatchObj.batch.producedQty || 0) + (parseFloat(outputCrates) || 0))} Crates</b>.
                </p>

                {/* Handover Communication from Outgoing Operator */}
                {(() => {
                  const lastSlice = activeBatchObj.batch.slices && activeBatchObj.batch.slices.length > 0
                    ? activeBatchObj.batch.slices[activeBatchObj.batch.slices.length - 1]
                    : null;
                  if (!lastSlice) return null;
                  return (
                    <div className="mt-2 pt-2 border-t border-blue-200 space-y-1 bg-white/65 p-2 rounded-lg">
                      <div className="font-extrabold text-blue-950 uppercase tracking-wider text-[9px] flex items-center gap-1">
                        <span>💬 Handover Info from Outgoing Operator (ट्रेसेबिलिटी नोट):</span>
                      </div>
                      <div className="text-[11px] text-slate-800 leading-relaxed">
                        • Outgoing: <b>{lastSlice.operator}</b> ➡️ Relieved By: <b>{lastSlice.relievedByOperator}</b><br />
                        • Machine Display Handover Reading: <b className="text-blue-800">{lastSlice.endMeterReading || lastSlice.strokeCount || 'N/A'} Strokes</b><br />
                        • Operator Note: <span className="italic text-slate-600">"{lastSlice.notes || 'No remarks left.'}"</span>
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}

            {/* Output and scrap entries */}
            <div className="bg-slate-50 border border-slate-200 p-3.5 rounded-xl space-y-3">
              <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                <span className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                  <Scissors className="w-4 h-4 text-emerald-600" />
                  <span>Output Reporting & Scrap/Rejection Counter Deduction:</span>
                </span>
                <span className="text-[10px] font-bold text-slate-500">
                  Main Counter Auto-Calculation
                </span>
              </div>

              {/* Row 1: Production Additions (Quantity to be added to main counter) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-emerald-50/50 p-3 rounded-xl border border-emerald-200">
                <div>
                  <label className="block text-xs font-bold text-emerald-900 uppercase mb-1 flex items-center gap-1">
                    <Box className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Passed Cut Crates Output (Current Shift):</span>
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={outputCrates}
                    onChange={(e) => setOutputCrates(e.target.value)}
                    placeholder="e.g. 5 or 0.5 Crates"
                    className="w-full px-3 py-2 bg-white border border-emerald-300 rounded-lg text-xs font-bold text-slate-800 outline-none focus:border-emerald-500"
                  />
                  <span className="text-[10px] text-emerald-700 mt-0.5 block font-medium">
                    {liveCratesDone > 0 ? `= ${(Math.round(liveCratesDone * effectiveCutPcs)).toLocaleString()} Pcs (@ ${effectiveCutPcs.toLocaleString()} pcs/crate)` : 'Decimals allowed (e.g. 0.5, 1.5)'}
                  </span>
                </div>

                <div>
                  <label className="block text-xs font-bold text-amber-900 uppercase mb-1 flex items-center gap-1">
                    <span>+ Loose Pieces (Loose Pieces - Will be added to main counter):</span>
                  </label>
                  <input
                    type="number"
                    value={loosePiecesInput}
                    onChange={(e) => setLoosePiecesInput(e.target.value)}
                    placeholder="0"
                    className="w-full px-3 py-2 bg-white border border-amber-300 rounded-lg text-xs font-bold text-slate-800 outline-none focus:border-amber-500"
                  />
                  <span className="text-[10px] text-amber-700 mt-0.5 block font-medium">
                    Main counter me crate pieces ke sath PLUS (+) hoga
                  </span>
                </div>
              </div>

              {/* Row 2: Rejection Pieces (Deducted) vs Material Scrap KG (Separate Scrap, Not Deducted from Pieces) */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {/* 1. Defective / Rejected Pieces: MINUS from pieces */}
                <div className="bg-rose-50/70 p-3 rounded-xl border border-rose-300 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-black text-rose-950 uppercase flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                      <span>1. Rejected Pieces:</span>
                    </label>
                    <span className="text-[10px] font-black text-rose-800 bg-rose-200 px-2 py-0.5 rounded-md border border-rose-300">
                      MINUS (-) FROM PIECES
                    </span>
                  </div>
                  <input
                    type="number"
                    min="0"
                    value={rejectedPcsInput}
                    onChange={(e) => handleRejectedPcsChange(e.target.value)}
                    placeholder="0"
                    className="w-full px-3 py-2 bg-white border border-rose-400 rounded-lg text-sm font-black text-rose-800 outline-none focus:border-rose-600 shadow-2xs"
                  />
                  <span className="text-[11px] text-rose-800 font-semibold block leading-tight">
                    ⚠️ <b>Only these rejected pieces will be minus (-) from prepared pieces.</b> (Both will not mix)
                  </span>
                </div>

                {/* 2. Cutting Material Scrap (KG): Extra Paper Scrap, NOT deducted from pieces */}
                <div className="bg-amber-50/70 p-3 rounded-xl border border-amber-300 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-black text-amber-950 uppercase flex items-center gap-1.5">
                      <Recycle className="w-4 h-4 text-amber-700 shrink-0" />
                      <span>2. Cutting Material Scrap KG:</span>
                    </label>
                    <span className="text-[10px] font-black text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded-md border border-emerald-300">
                      EXTRA SCRAP (NOT MINUS FROM PCS)
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={scrapKg}
                      onChange={(e) => handleScrapKgChange(e.target.value)}
                      placeholder="0.00"
                      className="w-full px-3 py-2 bg-white border border-amber-400 rounded-lg text-sm font-black text-amber-950 outline-none focus:border-amber-600 shadow-2xs"
                    />
                    <span className="text-xs font-black text-amber-900 shrink-0 bg-amber-200/80 px-2 py-2 rounded-lg border border-amber-300">
                      KG
                    </span>
                  </div>
                  <span className="text-[11px] text-amber-900 font-semibold block leading-tight">
                    ℹ️ <b>Extra paper scrap from cutting will directly add to scrap account. It will not be minus from pieces.</b>
                  </span>
                </div>
              </div>

              {/* Row 2.5: Additive / Cumulative Adhesive/Glue Issue Control */}
              <div className="bg-teal-50/80 p-4 rounded-2xl border-2 border-teal-300 space-y-3 shadow-xs">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 bg-teal-100 text-teal-800 rounded-xl border border-teal-200">
                      <Droplets className="w-5 h-5 text-teal-700 shrink-0" />
                    </div>
                    <div>
                      <span className="text-xs font-black text-teal-950 uppercase tracking-wide flex items-center gap-1.5">
                        <span>3. Adhesive Glue Usage (ग्लू यूज़ एंट्री - एडिटिव)</span>
                      </span>
                      <span className="text-[11px] text-teal-800 font-medium block">
                        Planned Brand: <b>{activeBatchObj.job.targetGlueBrand || activeBatchObj.batch.glueBrand || 'Pidilite W-10 (Food Grade Adhesive)'}</b>
                      </span>
                    </div>
                  </div>

                  {/* Cumulative Total Box */}
                  <div className="flex items-center gap-2">
                    <div className="bg-white border-2 border-teal-500 rounded-xl px-3.5 py-1.5 shadow-2xs text-right">
                      <span className="text-[10px] uppercase font-black text-teal-700 block tracking-wider">
                        कुल ग्लू खपत (Total Used)
                      </span>
                      <span className="text-base font-black text-teal-950 font-mono">
                        {((activeBatchObj.batch.glueUsageKg ?? activeBatchObj.job.glueUsageKg) || 0).toFixed(2)} KG
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setDirectGlueInput(String((activeBatchObj.batch.glueUsageKg ?? activeBatchObj.job.glueUsageKg) || 0));
                        setIsDirectEditGlueOpen(!isDirectEditGlueOpen);
                      }}
                      className="p-2 text-teal-800 hover:text-teal-950 bg-teal-100 hover:bg-teal-200 border border-teal-300 rounded-xl cursor-pointer text-xs font-bold transition flex items-center gap-1"
                      title="Direct edit or reset total glue consumed"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">एडिट</span>
                    </button>
                  </div>
                </div>

                {/* Additive Issue Input + OK / Save Button */}
                <div className="bg-white p-3 rounded-xl border border-teal-200 shadow-2xs space-y-2">
                  <label className="text-xs font-bold text-teal-950 flex items-center justify-between flex-wrap gap-1">
                    <span>नया ग्लू इश्यू करें (Enter Glue Qty to Issue & Save):</span>
                    <span className="text-[10px] text-slate-500 font-normal">
                      (उदा: 5 लिख के OK दबाएं, फिर 10 लिख के OK दबाएं = 15 KG होगा)
                    </span>
                  </label>
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <input
                        type="number"
                        step="any"
                        min="0"
                        value={glueIssueInput}
                        onChange={(e) => setGlueIssueInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleConfirmAddGlue();
                          }
                        }}
                        placeholder="उदा: 5 या 10 KG..."
                        className="w-full pl-3 pr-10 py-2 bg-slate-50 border-2 border-teal-300 rounded-xl text-sm font-black text-teal-950 outline-none focus:border-teal-600 focus:bg-white transition"
                      />
                      <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-black text-teal-700">
                        KG
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={handleConfirmAddGlue}
                      disabled={!glueIssueInput || parseFloat(glueIssueInput) <= 0}
                      className="px-4 py-2 bg-teal-600 hover:bg-teal-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-extrabold text-xs sm:text-sm rounded-xl transition shadow-md flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      <Check className="w-4 h-4" />
                      <span>ओके / सेव (Save & Add)</span>
                    </button>
                  </div>

                  {/* Success feedback notification */}
                  {glueSuccessMsg && (
                    <div className="p-2 bg-emerald-50 border border-emerald-300 rounded-lg text-emerald-900 text-xs font-bold flex items-center gap-2 animate-in fade-in duration-150">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>{glueSuccessMsg}</span>
                    </div>
                  )}

                  {/* Recent Glue Transactions for this batch/job */}
                  {((activeBatchObj.batch.glueEntries && activeBatchObj.batch.glueEntries.length > 0) ||
                    (activeBatchObj.job.glueEntries && activeBatchObj.job.glueEntries.length > 0) ||
                    (state.glueUsageLogs || []).some(g => g.batchId === activeBatchObj.batch.batchId)) && (
                    <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] font-bold text-teal-900 uppercase">
                        इश्यू हिस्ट्री (Issue Log):
                      </span>
                      {(
                        activeBatchObj.batch.glueEntries ||
                        activeBatchObj.job.glueEntries ||
                        (state.glueUsageLogs || []).filter(g => g.batchId === activeBatchObj.batch.batchId)
                      ).map((entry, eIdx) => (
                        <span
                          key={entry.id || eIdx}
                          className="text-[11px] font-extrabold bg-teal-50 border border-teal-300 text-teal-950 px-2 py-0.5 rounded-md flex items-center gap-1"
                        >
                          +{entry.quantityKg} KG
                          <span className="text-[9px] font-normal text-slate-500">
                            ({entry.time || 'Logged'})
                          </span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Direct Edit / Reset Drawer */}
                {isDirectEditGlueOpen && (
                  <div className="p-3 bg-amber-50 border border-amber-300 rounded-xl space-y-2 animate-in fade-in duration-150">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-amber-950 flex items-center gap-1">
                        <Pencil className="w-3.5 h-3.5 text-amber-700" />
                        <span>कुल ग्लू खपत सीधे सेट करें (Directly Set Cumulative Total KG):</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setIsDirectEditGlueOpen(false)}
                        className="text-xs text-amber-800 hover:text-amber-950 font-bold cursor-pointer"
                      >
                        ✕ बंद करें
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        step="any"
                        min="0"
                        value={directGlueInput}
                        onChange={(e) => setDirectGlueInput(e.target.value)}
                        placeholder="कुल ग्लू KG"
                        className="flex-1 px-3 py-2 bg-white border border-amber-400 rounded-lg text-sm font-bold text-amber-950 outline-none"
                      />
                      <button
                        type="button"
                        onClick={handleDirectSetGlueTotal}
                        className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs rounded-lg cursor-pointer transition"
                      >
                        अपडेट करें (Set Total)
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Row 3: Live Main Counter Summary Breakdown */}
              <div className="bg-slate-900 text-white p-3.5 rounded-xl space-y-2.5">
                <div className="text-[11px] font-extrabold text-slate-300 uppercase flex items-center justify-between">
                  <span className="flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                    <span>Main Counter Live Calculation:</span>
                  </span>
                  <span className="text-amber-300 font-mono text-[10px] bg-slate-800 px-2 py-0.5 rounded">
                    Crates + Loose - Only rejected pieces
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                  <span className="bg-emerald-950 text-emerald-300 px-2.5 py-1 rounded-md border border-emerald-700">
                    Crates: {(Math.round(liveCratesDone * effectiveCutPcs)).toLocaleString()} Pcs
                  </span>
                  <span className="text-slate-400 font-bold">+</span>
                  <span className="bg-amber-950 text-amber-300 px-2.5 py-1 rounded-md border border-amber-700">
                    Loose: {liveLooseDone.toLocaleString()} Pcs
                  </span>
                  <span className="text-slate-400 font-bold">-</span>
                  <span className="bg-rose-950 text-rose-300 px-2.5 py-1 rounded-md border border-rose-700">
                    Rejected: {liveRejectedPcsVal.toLocaleString()} Pcs
                  </span>
                  <span className="text-slate-400 font-bold">=</span>
                  <span className="bg-emerald-500 text-slate-950 font-black text-sm px-3.5 py-1 rounded-lg shadow-md">
                    Net Output: {liveNetCutPcs.toLocaleString()} Flat Blanks
                  </span>
                  <div className="w-full sm:w-auto ml-auto pt-1 sm:pt-0">
                    <span className="bg-amber-400/20 text-amber-200 border border-amber-400/30 px-2.5 py-1 rounded-md text-[11px] font-bold flex items-center gap-1">
                      <Recycle className="w-3.5 h-3.5 text-amber-400" />
                      <span>Separate Cutting Scrap: <b>{liveScrapKgVal} KG</b> (Not minus from pieces)</span>
                    </span>
                  </div>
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

              {/* Action Buttons */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setIsCrewModalOpen(true)}
                  className="py-2.5 bg-blue-700 hover:bg-blue-800 text-white font-extrabold text-xs rounded-xl transition flex items-center justify-center gap-1 cursor-pointer shadow-xs"
                  title="Change Station Crew & Helper"
                >
                  <Users className="w-3.5 h-3.5" /> Crew & Helper
                </button>
                <button
                  type="button"
                  onClick={() => setIsGlueModalOpen(true)}
                  className="py-2.5 bg-teal-600 hover:bg-teal-700 text-white font-extrabold text-xs rounded-xl transition flex items-center justify-center gap-1 cursor-pointer shadow-xs"
                  title="Enter Adhesive Glue Usage"
                >
                  <Droplets className="w-3.5 h-3.5" /> Glue Usage
                </button>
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
                    setUnissueQtyInput('1');
                    setIsUnissueModalOpen(true);
                  }}
                  className="py-2.5 bg-slate-700 hover:bg-slate-800 text-white font-bold text-xs rounded-xl transition flex items-center justify-center gap-1 cursor-pointer shadow-xs"
                  title="Return unused slit rolls back to Slitting stock"
                >
                  <Undo2 className="w-3.5 h-3.5" /> Issue Return
                </button>
                <button
                  type="button"
                  onClick={() => setIsCancelConfirmOpen(true)}
                  className="py-2.5 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-xl transition flex items-center justify-center gap-1 cursor-pointer shadow-xs"
                  title="Cancel and delete active cutting batch"
                >
                  <XCircle className="w-3.5 h-3.5" /> Cancel Run
                </button>
                <button
                  type="button"
                  onClick={() => setIsShiftHandoverModalOpen(true)}
                  className="py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold text-xs rounded-xl transition flex items-center justify-center gap-1 cursor-pointer shadow-xs"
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
                <div className="flex flex-col gap-1">
                  <button
                    type="button"
                    onClick={handleFinish}
                    disabled={isSaving}
                    className="py-2.5 bg-[#2f855a] hover:bg-[#276749] text-white font-bold text-xs rounded-xl transition flex items-center justify-center gap-1 cursor-pointer shadow-xs disabled:opacity-50 disabled:cursor-not-allowed w-full"
                  >
                    <Square className="w-3.5 h-3.5" /> {isSaving ? 'Saving...' : 'Finish Run'}
                  </button>
                  {isSaving && (
                    <span className="text-[10px] text-slate-500 text-center">Processing...</span>
                  )}
                  {(!outputCrates && !loosePiecesInput) && (
                    <span className="text-[10px] text-rose-500 text-center">Please fill Actual Sheets Cut</span>
                  )}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-500 text-center">
            ⚪ Workstation [{selectedMachine}] is currently IDLE. Select slit rolls below to start a run.
          </div>
        )}
      </div>

      {/* ======================================================== */}
      {/* START / ISSUE SLIT ROLLS TO WORKSTATION FORM */}
      {/* ======================================================== */}
      <div className="border-t border-slate-200 pt-4">
        <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
          <h4 className="text-xs font-extrabold text-slate-800 uppercase tracking-wide flex items-center gap-1.5 m-0">
            <Play className="w-4 h-4 text-blue-600" />
            Start or Top-up Cutting Run on [{selectedMachine}]:
          </h4>
          <span className="text-[11px] font-extrabold bg-indigo-50 text-indigo-800 border border-indigo-200 px-2.5 py-1 rounded-lg flex items-center gap-1.5">
            <span>🛡️ Supervisor on Duty:</span>
            <span className="font-mono text-indigo-950 font-black">{currentSupervisor}</span>
          </span>
        </div>

        <form onSubmit={handleStartRun} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-bold text-purple-700 uppercase mb-1">
                Cutting Operator Name <span className="text-rose-600">*Mandatory</span>:
              </label>
              <input
                type="text"
                list="cutWorkerList"
                value={operatorName}
                onChange={(e) => setOperatorName(e.target.value)}
                placeholder="Type Operator Name..."
                className="w-full px-3 py-2 bg-white border border-purple-300 rounded-lg text-xs font-bold uppercase text-slate-800 outline-none"
                required
              />
              <datalist id="cutWorkerList">
                {cutWorkers.map((w, idx) => (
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

            <div>
              <label className="block text-xs font-bold text-blue-700 uppercase mb-1">
                Filter Queue by Product:
              </label>
              <select
                value={filterProduct}
                onChange={(e) => {
                  setFilterProduct(e.target.value);
                  setSelectedPendingJobId('');
                }}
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
                  <span>👥 Crew & Helper Popup (Modal)</span>
                </button>
                <span className="text-[11px] text-amber-800 font-medium">
                  (e.g. Operator + 2 Helpers will appear on side)
                </span>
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

              <div className="flex items-center gap-1">
                <input
                  type="text"
                  value={newHelperInput}
                  onChange={(e) => setNewHelperInput(e.target.value)}
                  placeholder="+ New helper name..."
                  className="px-2 py-1 bg-white border border-amber-300 rounded-lg text-xs font-bold uppercase text-slate-800 outline-none w-36"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      const val = newHelperInput.trim().toUpperCase();
                      if (val && !assignedHelpers.includes(val)) {
                        setAssignedHelpers([...assignedHelpers, val]);
                        setNewHelperInput('');
                      }
                    }
                  }}
                />
                <button
                  type="button"
                  onClick={() => {
                    const val = newHelperInput.trim().toUpperCase();
                    if (val && !assignedHelpers.includes(val)) {
                      setAssignedHelpers([...assignedHelpers, val]);
                      setNewHelperInput('');
                    }
                  }}
                  className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs rounded-lg transition cursor-pointer"
                >
                  + Add
                </button>
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
              Select Slit Rolls Job from Queue:
            </label>
            <select
              value={selectedPendingJobId}
              onChange={(e) => {
                setSelectedPendingJobId(e.target.value);
                setIssueRollsQty(''); // Keep empty so operator must enter manually to avoid confusion
              }}
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800 outline-none"
            >
              <option value="">-- SELECT SLIT ROLLS QUEUE --</option>
              {pendingSlitJobs.map((j) => {
                const allReels = getJobAllReels(j);
                const reelsLabel = allReels.length > 1
                  ? `Jumbo Reels (${allReels.length}): ${allReels.join(', ')}`
                  : `Reel: ${allReels[0] || j.reelNo || 'RL-RAW-001'}`;
                const parentSrc = j.parentJobId ? jobs.find(p => p.id === j.parentJobId) : null;
                const availRollsDisplay = parentSrc ? (parentSrc.availableRolls ?? 0) : (j.availableRolls ?? 0);
                return (
                  <option key={j.id} value={j.id}>
                    {j.id} - {j.product} [{reelsLabel}] [{j.gsm || j.targetGsm || '-'}] [{j.paperBrand || 'ITC'}] (Avail: {availRollsDisplay} Rolls)
                  </option>
                );
              })}
            </select>
          </div>

          {selectedPendingJob && (() => {
            const allReels = getJobAllReels(selectedPendingJob);
            const reelBreakdown = getJobReelItemsBreakdown(selectedPendingJob);
            const parentSrc = selectedPendingJob.parentJobId ? jobs.find(p => p.id === selectedPendingJob.parentJobId) : null;
            const availRollsDisplay = parentSrc ? (parentSrc.availableRolls ?? 0) : (selectedPendingJob.availableRolls ?? 0);
            return (
              <div className="p-3.5 bg-blue-50/90 border-2 border-blue-200 rounded-xl text-xs space-y-2.5 shadow-2xs">
                <div className="flex items-center justify-between flex-wrap gap-2 border-b border-blue-200/80 pb-2">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-black uppercase text-blue-900 bg-blue-100 px-2 py-0.5 rounded border border-blue-300">
                      Selected Job #{selectedPendingJob.id}
                    </span>
                    <span className="font-extrabold text-slate-900 text-sm">{selectedPendingJob.product}</span>
                    <div className="flex items-center gap-2 text-[11px] text-slate-600 font-medium ml-2 border-l border-blue-200 pl-2">
                      <span>Layers: <b className="text-slate-800">{selectedPendingJob.targetLayers || '9 Layers'}</b></span>
                      <span>GSM: <b className="text-slate-800">{selectedPendingJob.targetGsm || selectedPendingJob.gsm || 'N/A'}</b></span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-slate-600 font-medium">Available Slit Rolls:</span>
                    <span className="font-black text-sm text-blue-800 bg-white px-2 py-0.5 rounded border border-blue-300">
                      {availRollsDisplay} Rolls
                    </span>
                  </div>
                </div>

                {/* STRICT OPERATIONAL HARD-LOCK SPECIFICATION CARD */}
                <div className="bg-white/95 p-3 rounded-xl border border-blue-200 shadow-2xs space-y-2">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-1.5">
                    <span className="text-[10px] font-black uppercase text-blue-950 flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5 text-blue-700" />
                      PPC Master Specification Hard-Lock
                    </span>
                    <span className="text-[10px] font-extrabold text-blue-800 bg-blue-50 px-2 py-0.5 rounded-full border border-blue-200 flex items-center gap-1">
                      <ShieldCheck className="w-3 h-3 text-blue-600" /> 100% Read-Only (Bound to Job #{selectedPendingJob.id})
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                      <span className="block text-[10px] uppercase font-bold text-slate-500 mb-1">
                        Target Product (Locked):
                      </span>
                      <div className="flex items-center gap-1.5 text-xs font-black text-slate-900">
                        <Lock className="w-3.5 h-3.5 text-slate-500" />
                        <span>{selectedPendingJob.product}</span>
                      </div>
                    </div>

                    <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                      <span className="block text-[10px] uppercase font-bold text-slate-500 mb-1">
                        Layer Configuration:
                      </span>
                      <div className="flex items-center gap-1.5 text-xs font-black text-slate-900">
                        <Layers className="w-3.5 h-3.5 text-indigo-600" />
                        <span>{selectedPendingJob.targetLayers || '9 Layers'} (PPC Master Spec)</span>
                      </div>
                    </div>

                    <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                      <span className="block text-[10px] uppercase font-bold text-slate-500 mb-1">
                        GSM Specification:
                      </span>
                      <div className="flex items-center gap-1.5 text-xs font-black text-slate-900">
                        <Lock className="w-3.5 h-3.5 text-slate-500" />
                        <span>{selectedPendingJob.targetGsm || selectedPendingJob.gsm || '-'}</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* All Jumbo Reels Traceability Badges */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[10px] font-extrabold text-blue-950 uppercase tracking-wide">
                      Mother Jumbo Reels Used in this Job ({allReels.length} Reels):
                    </span>
                    <button 
                      onClick={() => onNavigateToTraceability?.(selectedPendingJob.id)}
                      className="text-[10px] text-emerald-800 font-bold bg-emerald-100 px-2 py-0.5 rounded border border-emerald-200 cursor-pointer hover:bg-emerald-200 transition"
                    >
                      ✓ 100% Traceability Active
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {allReels.map((r, idx) => (
                      <div
                        key={idx}
                        className="flex items-center gap-1.5 font-mono text-xs bg-white text-blue-950 font-black px-2 py-1 rounded-lg border border-blue-300 shadow-2xs"
                      >
                        <span className="w-4 h-4 rounded-full bg-blue-600 text-white flex items-center justify-center text-[9px] font-black">
                          {idx + 1}
                        </span>
                        <span>Reel: {r}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Multi-reel Itemized Breakdown */}
                {reelBreakdown.length > 0 && (
                  <div className="bg-white/90 p-2 rounded-lg border border-blue-200 text-[11px]">
                    <span className="text-[10px] uppercase font-bold text-slate-500 block mb-1">
                      Individual Jumbo Reel Production Log:
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                      {reelBreakdown.map((item, idx) => (
                        <div key={idx} className="p-1.5 bg-slate-50 rounded border border-slate-200 font-medium text-slate-800">
                          <div className="font-mono font-bold text-blue-900">Reel #{idx + 1}: {item.reelNo}</div>
                          <div className="text-[10px] text-slate-600 flex justify-between mt-0.5">
                            <span>{item.rolls || Math.floor((selectedPendingJob.availableRolls || 0) / reelBreakdown.length)} Rolls</span>
                            <span>{item.weightKg || Math.round((selectedPendingJob.inputWeightKg || 200) / reelBreakdown.length)} KG In</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="bg-white/80 p-2.5 rounded-lg border border-blue-200 text-xs space-y-2">
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-800 font-bold">
                    <span className="text-slate-500 uppercase">📄 Specified Paper:</span>
                    <span className="text-blue-900 font-extrabold bg-blue-100 px-2 py-0.5 rounded border border-blue-200">
                      {selectedPendingJob.paperBrand || 'ITC'} • {selectedPendingJob.gsm || selectedPendingJob.targetGsm || '-'}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-800 font-bold">
                    <span className="text-slate-500 uppercase">💧 Adhesive/Glue:</span>
                    <span className="text-teal-900 font-extrabold bg-teal-100 px-2 py-0.5 rounded border border-teal-200">
                      {selectedPendingJob.targetGlueBrand || 'Pidilite W-10 (Food Grade Adhesive)'}
                    </span>
                  </div>
                  <span className="text-[10px] text-slate-500 italic block leading-snug">
                    🔒 Pre-defined BOM specifications pre-filled from Planning Desk (PPC). Operator cannot change glue brand.
                  </span>
                  {selectedPendingJob.customRemark && (
                    <div className="text-[11px] text-slate-600 italic mt-1 border-t border-slate-100 pt-1">
                      Note: {selectedPendingJob.customRemark}
                    </div>
                  )}
                </div>

                {/* Stacking sequence layout guide */}
                {renderWindingSequence(selectedPendingJob)}
              </div>
            );
          })()}

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs font-bold text-slate-700 uppercase">
                Enter Slit Rolls to Issue (Roll Count) *:
              </label>
              <div className="flex items-center gap-1">
                {[1, 2, 4, 6].map((num) => (
                  <button
                    key={num}
                    type="button"
                    onClick={() => setIssueRollsQty(String(num))}
                    className={`px-2 py-0.5 rounded text-[11px] font-bold border transition cursor-pointer ${
                      issueRollsQty === String(num)
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    {num} Rolls
                  </button>
                ))}
              </div>
            </div>
            <input
              type="number"
              value={issueRollsQty}
              onChange={(e) => setIssueRollsQty(e.target.value)}
              placeholder="Enter Rolls Quantity"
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
            <span>Start Cutting Run on {selectedMachine}</span>
          </button>
        </form>
      </div>

      {/* ======================================================== */}
      {/* CUTTING REELS & TRACEABILITY REGISTER (BOTTOM TEMPLATE MATCHING SLITTING) */}
      {/* ======================================================== */}
      {/* ======================================================== */}
      {/* CUTTING REELS & TRACEABILITY REGISTER (BOTTOM TEMPLATE MATCHING SLITTING) */}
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
          const cutBatches = (j.runningBatches || []).filter((b) => b.stage === 'Cutting' || b.machine.startsWith('Cutting'));
          const cutStageLedger = getJobStageShiftLedger(j, 'Cutting', state);
          const cutPcsStd = j.pcsPerCrateCutting || state.crateCapacityMaster?.[j.product]?.cuttingPcs || 10000;
          const totalCutPieces = j.totalCutPieces || ((j.availableCuttingCrates || 0) * cutPcsStd);
          const totalScrapKg = cutBatches.reduce((sum, b) => sum + (b.scrapKg || 0), 0);
          const totalInRolls = cutBatches.reduce((sum, b) => sum + (b.issuedQty || 0), 0);
          const inKgEst = totalInRolls > 0 ? (totalInRolls * 12) : ((j.inputWeightKg || 200));

          const latestLog = (state.logs || []).filter((l) => l.jobId === j.id).slice(-1)[0];
          const entryDate = latestLog?.rawDate || (j.createdAt ? j.createdAt.split('T')[0] : new Date().toISOString().split('T')[0]);
          const entryTime = latestLog?.startTime || (latestLog?.timestamp ? latestLog.timestamp.split(',')[1]?.trim() : '');
          const paperBrand = j.paperBrand || 'ITC';
          const remark = j.customRemark || 'Standard';
          const stock = j.availableCuttingCrates || 0;
          const stockPieces = stock > 0 ? Math.round(stock * cutPcsStd) : 0;

          const hasActiveCutting = cutBatches.some((b) => b.status === 'Running' || b.status === 'Held');
          const parentSrc = j.parentJobId ? jobs.find((p) => p.id === j.parentJobId) : null;
          const effectiveAvailRolls = parentSrc ? (parentSrc.availableRolls || 0) : (j.availableRolls || 0);
          const isPastCuttingStage =
            j.stage === 'Cutting Completed' ||
            j.stage === 'Forming' ||
            j.stage === 'QC' ||
            j.stage === 'Packing' ||
            j.stage === 'Dispatched' ||
            j.status === 'CUTTING_COMPLETED' ||
            j.status === 'Completed';
          const isActiveInCutting =
            hasActiveCutting ||
            (!isPastCuttingStage &&
              (effectiveAvailRolls > 0 ||
                j.stage === 'Slitting Completed' ||
                j.stage === 'Cutting' ||
                j.status === 'READY_FOR_CUTTING' ||
                j.status === 'CUTTING_IN_PROGRESS'));
          const isCompletedInCutting =
            !hasActiveCutting &&
            (isPastCuttingStage || (cutBatches.length > 0 && effectiveAvailRolls <= 0));

          // Status representation
          let statusText = j.stage || '';
          if (stock > 0) {
            statusText = `Pending Forming (${stock} Crates)`;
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
            stockPieces: stockPieces,
            totalCutPieces,
            totalScrapKg,
            totalInRolls,
            statusText,
            cutStageLedger,
            cutBatches,
            isActiveInCutting,
            isCompletedInCutting
          };
        });

        const activeCount = processedJobs.filter((item) => item.isActiveInCutting).length;
        const completedCount = processedJobs.filter((item) => item.isCompletedInCutting).length;

        // 0. Stage Queue Tab Filter
        let filtered = processedJobs;
        if (tableTab === 'ACTIVE') {
          filtered = filtered.filter((item) => item.isActiveInCutting);
        } else if (tableTab === 'COMPLETED') {
          filtered = filtered.filter((item) => item.isCompletedInCutting);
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
              item.cutBatches.some((b) => (b.worker || '').toLowerCase().includes(q) || b.machine.toLowerCase().includes(q) || b.batchId.toLowerCase().includes(q))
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
          const headers = ['Job ID', 'Date', 'Time', 'Reel No.', 'GSM', 'Paper Mill', 'Product', 'Remarks / Lot', 'Stock (Crates)', 'Pieces', 'In (Rolls)', 'Out (Crates)', 'Scrap (KG)', 'Stage Status'];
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
            escapeCSV(item.totalCutPieces),
            escapeCSV(item.totalInRolls),
            escapeCSV(item.stock),
            escapeCSV(item.totalScrapKg),
            escapeCSV(item.statusText)
          ]);

          const csvContent = '\uFEFF' + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
          const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.setAttribute('href', url);
          link.setAttribute('download', `Cutting_Traceability_Register_${new Date().toISOString().split('T')[0]}.csv`);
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
                  <span>Cutting Reels & Traceability Register</span>
                </h3>
                <p className="text-xs text-slate-500 m-0">
                  Reel number, GSM, and forward traceability status for each cutting job ID
                </p>
                <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl border border-slate-200">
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
                        <span>Cut Stock</span>
                        {sortColumn === 'stock' ? (sortOrder === 'asc' ? <ArrowUp className="w-3 h-3 text-blue-600" /> : <ArrowDown className="w-3 h-3 text-blue-600" />) : <ArrowUpDown className="w-3 h-3 text-slate-400" />}
                      </div>
                    </th>
                    <th className="p-3 text-right">In / Out / Scrap (KG)</th>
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
                            {item.cutBatches.length > 0 && (
                              <span className="font-mono text-[10px] bg-purple-50 text-purple-800 px-1 py-0.5 rounded border border-purple-200">
                                Lot: {item.cutBatches[0].batchId}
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
                          {item.cutStageLedger.totalShifts > 1 && (
                            <div className="flex flex-wrap gap-1 mt-1">
                              <span
                                className="bg-indigo-50 text-indigo-900 border border-indigo-200 px-1.5 py-0.5 rounded text-[10px] font-bold inline-flex items-center gap-1 cursor-help"
                                title={item.cutStageLedger.items.map(it => `${it.date} | ${it.shift} (${it.operator}): ${it.producedQty} Crates, ${it.scrapKg || 0}kg Scrap`).join(' \n ')}
                              >
                                <RotateCcw className="w-2.5 h-2.5 text-indigo-600" />
                                <span>{item.cutStageLedger.totalShifts} Shifts Handover</span>
                              </span>
                            </div>
                          )}
                        </td>
                        <td className="p-2.5 text-right font-extrabold text-emerald-700">
                          {item.stock} Crates
                          <div className="text-[10px] text-emerald-600 font-semibold">
                            ({(item.stockPieces ?? 0).toLocaleString()} Blanks)
                          </div>
                          {item.totalCutPieces > item.stockPieces && (
                            <div className="text-[9px] text-slate-400 font-medium">
                              (Cum: {item.totalCutPieces.toLocaleString()})
                            </div>
                          )}
                        </td>
                        <td className="p-2.5 text-right font-mono text-xs">
                          <div className="flex flex-col items-end">
                            <span className="text-slate-700 font-bold">
                              In: {item.totalInRolls > 0 ? `${item.totalInRolls} Rolls` : `${j.availableRolls || 0} Rolls`}
                            </span>
                            <span className="text-blue-700 font-medium">
                              Out: {item.stock} Crates
                            </span>
                            {item.totalScrapKg > 0 && (
                              <span className="text-rose-700 font-bold text-[11px]">
                                Scrap: {item.totalScrapKg} KG
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="p-2.5 text-center">
                          {item.stock > 0 ? (
                            <span className="text-[10px] font-extrabold bg-blue-100 text-blue-800 border border-blue-300 px-2 py-0.5 rounded-full inline-flex items-center gap-1">
                              Pending Forming ({item.stock} Crates)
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
                            {item.isCompletedInCutting && (
                              <button
                                type="button"
                                onClick={() => handleOpenEditCuttingJob(j)}
                                className="px-2 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 rounded-lg font-bold text-[11px] transition inline-flex items-center gap-1 cursor-pointer"
                                title="Edit Completed Cutting Entry"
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
                          ? 'No active jobs in Cutting queue right now. Completed jobs are under the "✅ Completed / Edit" tab.'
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
                <h3 className="text-sm font-extrabold text-slate-900 m-0">Forward Cut Crates to Forming Queue</h3>
                <p className="text-[11px] text-slate-500 m-0">Forward crates while cutting machine continues running</p>
              </div>
            </div>

            <div className="bg-purple-50 p-3 rounded-xl text-xs space-y-1 text-purple-900">
              <div>Job: <b>{activeBatchObj.job.id}</b> ({activeBatchObj.job.product})</div>
              <div>Machine: <b>{selectedMachine}</b> | Operator: <b>{activeBatchObj.batch.worker}</b></div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                Enter Cut Crates to Forward:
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
                  <span>Equates to Flat Pieces:</span>
                  <span className="font-black text-purple-950">
                    {((parseInt(forwardQtyInput, 10) || 0) * (effectiveCutPcs || 10000)).toLocaleString()} Flat Blanks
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
                onClick={handleConfirmForwardPartial}
                className="px-4 py-2 text-xs font-extrabold text-white bg-purple-600 hover:bg-purple-700 rounded-xl cursor-pointer shadow-xs flex items-center gap-1"
              >
                <Check className="w-4 h-4" /> Confirm Forward
              </button>
            </div>
          </div>
        </div>
      )}



      {/* Un-issue Slit Rolls Modal */}
      {isUnissueModalOpen && activeBatchObj && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl border border-slate-200">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
              <Undo2 className="w-5 h-5 text-slate-700" />
              <div>
                <h3 className="text-sm font-extrabold text-slate-900 m-0">Return Slit Rolls (Un-issue)</h3>
                <p className="text-[11px] text-slate-500 m-0">Return unused slit rolls back to Slitting stock</p>
              </div>
            </div>
            <div className="space-y-2 text-xs">
              <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200 flex justify-between">
                <span>Currently Issued on {selectedMachine}:</span>
                <strong>{activeBatchObj.batch.issuedQty || 0} Slit Rolls</strong>
              </div>
              <label className="block font-bold text-slate-700 uppercase">Quantity to Return:</label>
              <input
                type="number"
                min={1}
                max={activeBatchObj.batch.issuedQty || 1}
                value={unissueQtyInput}
                onChange={(e) => setUnissueQtyInput(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-bold"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsUnissueModalOpen(false)}
                className="px-4 py-2 text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmQuickUnissue}
                className="px-4 py-2 text-xs font-extrabold text-white bg-slate-800 hover:bg-slate-900 rounded-xl cursor-pointer flex items-center gap-1"
              >
                <Undo2 className="w-3.5 h-3.5" /> Return Rolls
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cancel Run Confirm Modal */}
      {isCancelConfirmOpen && activeBatchObj && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl border border-rose-200 animate-in fade-in duration-150">
            <div className="flex items-center gap-2 border-b border-rose-100 pb-3">
              <AlertCircle className="w-5 h-5 text-rose-600" />
              <div>
                <h3 className="text-sm font-extrabold text-rose-950 m-0">Cancel Cutting Run & Return Rolls</h3>
                <p className="text-[11px] text-slate-500 m-0">Safely cancel this cutting run and restore slit rolls</p>
              </div>
            </div>

            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs space-y-1.5 text-rose-900">
              <div>Are you sure you want to cancel Cutting Batch on <b>{selectedMachine}</b> for Job <b>{activeBatchObj.job.id}</b>?</div>
              <div className="font-extrabold text-rose-950 bg-white/80 p-2 rounded-lg border border-rose-200">
                📜 {activeBatchObj.batch.issuedQty || 0} Slit Rolls will be returned to Slitting Stock immediately.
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

      {/* Strict Quantity & Crate Audit Mismatch Error Modal */}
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
                <div className="text-[11px] font-bold text-slate-500 uppercase">1. Issued Input (Slit Rolls)</div>
                <div className="text-xl font-black text-slate-800">
                  {activeBatchObj?.batch.issuedQty || 0} Slit Rolls
                </div>
                <div className="text-slate-600 font-semibold">
                  Equiv: ~{auditMismatchError.inputCrates} Cut Crates max
                </div>
                <div className="font-black text-blue-900 text-sm pt-1.5 border-t border-slate-200">
                  Max Yield: {(auditMismatchError.inputPcs ?? 0).toLocaleString()} Blanks
                </div>
              </div>

              <div className="p-3.5 bg-rose-50/80 border border-rose-200 rounded-xl space-y-1.5">
                <div className="text-[11px] font-bold text-rose-600 uppercase">2. Claimed Output (Cutting)</div>
                <div className="text-xl font-black text-rose-950">
                  {auditMismatchError.outputCrates} Cut Crates
                </div>
                <div className="text-rose-700 font-semibold">
                  @ {(effectiveCutPcs ?? 0).toLocaleString()} Flat Blanks / Crate
                </div>
                <div className="font-black text-rose-950 text-sm pt-1.5 border-t border-rose-200">
                  Total Claimed: {(auditMismatchError.outputPcs ?? 0).toLocaleString()} Blanks
                </div>
              </div>
            </div>

            <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-950 space-y-1.5">
              <div className="font-bold flex items-center gap-1.5 text-amber-900">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>Conservation of Paper & Zero Tolerance Audit Rule:</span>
              </div>
              <p className="m-0 leading-relaxed text-[11px]">
                The total number of cut blanks produced cannot exceed the maximum physical capacity of the issued slit rolls. Under Zero Tolerance policy, this entry has been blocked.
              </p>
            </div>

            <div className="space-y-2 pt-2 border-t border-slate-100">
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <input
                  type="password"
                  value={overridePasswordInput}
                  onChange={(e) => {
                    setOverridePasswordInput(e.target.value);
                    setOverrideError(null);
                  }}
                  placeholder="Supervisor Override Password (MANOJ / 1234)"
                  className="flex-1 px-3 py-2 bg-amber-50 border border-amber-300 rounded-xl text-xs font-bold text-slate-800 outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    const pass = overridePasswordInput.trim();
                    const adminPass = state.adminPassword || 'MANOJ';
                    if (pass.toUpperCase() === 'MANOJ' || pass === '1234' || pass === adminPass) {
                      setOverrideError(null);
                      setOverridePasswordInput('');
                      setAuditMismatchError(null);
                      executeFinishJob(true);
                    } else {
                      setOverrideError('❌ Invalid Supervisor Password. Enter MANOJ or 1234.');
                    }
                  }}
                  className="px-4 py-2.5 bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 font-bold text-xs rounded-xl transition shadow-xs flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Shield className="w-4 h-4 text-amber-700" />
                  <span>Authorize Override & Finish</span>
                </button>
              </div>
              {overrideError && (
                <p className="text-xs font-extrabold text-rose-700 bg-rose-50 border border-rose-200 px-3 py-1.5 rounded-lg">
                  {overrideError}
                </p>
              )}
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setOverrideError(null);
                    setOverridePasswordInput('');
                    setAuditMismatchError(null);
                  }}
                  className="w-full sm:w-auto px-5 py-2.5 bg-rose-600 hover:bg-rose-700 text-white font-extrabold text-xs rounded-xl transition shadow-xs flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Acknowledge & Correct Quantities</span>
                </button>
              </div>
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

      {/* Shift Handover Modal */}
      {activeBatchObj && (
        <ShiftHandoverModal
          isOpen={isShiftHandoverModalOpen}
          onClose={() => setIsShiftHandoverModalOpen(false)}
          batch={activeBatchObj.batch}
          job={activeBatchObj.job}
          machine={selectedMachine}
          stageName="Cutting"
          availableWorkers={cutWorkers}
          availableHelpers={
            state.floorWorkers?.filter((w) => w.department === 'Cutting' && w.role === 'HELPER').map((w) => w.name) || [
              'MUKESH_HELPER',
              'RAMU_HELPER'
            ]
          }
          unitLabel="Cut Crates"
          piecesPerUnit={effectiveCutPcs}
          initialProducedQty={parseFloat(outputCrates) || undefined}
          initialLoosePieces={parseInt(loosePiecesInput, 10) || undefined}
          initialScrapQty={parseFloat(scrapKg) || undefined}
          initialHelpers={
            activeBatchObj.batch.helpers && activeBatchObj.batch.helpers.length > 0
              ? activeBatchObj.batch.helpers
              : assignedHelpers
          }
          onConfirmHandover={handleConfirmShiftHandover}
        />
      )}

      {/* Station Crew Assignment Modal */}
      <StationCrewModal
        isOpen={isCrewModalOpen}
        onClose={() => setIsCrewModalOpen(false)}
        machine={selectedMachine}
        stage="Cutting"
        shift={shift}
        currentOperator={activeBatchObj?.batch?.worker || operatorName}
        currentHelpers={
          activeBatchObj?.batch?.helpers && activeBatchObj.batch.helpers.length > 0
            ? activeBatchObj.batch.helpers
            : assignedHelpers
        }
        state={state}
        onConfirmCrew={handleConfirmCrew}
      />

      {/* Glue Usage Modal */}
      <GlueUsageModal
        isOpen={isGlueModalOpen}
        onClose={() => setIsGlueModalOpen(false)}
        state={state}
        onSaveState={onSaveState}
        defaultMachine={selectedMachine}
        defaultStage="Cutting"
        defaultJobId={activeBatchObj?.job.id || selectedPendingJobId}
        defaultBatchId={activeBatchObj?.batch.batchId}
      />

      {/* Adhesive Specification & Pre-Filled BOM Card Modal */}
      {showSpecModal && activeBatchObj && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-teal-200 animate-in fade-in duration-150">
            <div className="flex items-center gap-2 border-b border-teal-100 pb-3">
              <Droplets className="w-6 h-6 text-teal-600" />
              <div>
                <h3 className="text-sm font-extrabold text-teal-950 m-0">Adhesive & Glue Specifications</h3>
                <p className="text-[11px] text-slate-500 m-0">BOM allocation defined by Planning Desk (PPC)</p>
              </div>
            </div>

            <div className="space-y-3">
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                <div className="grid grid-cols-2 gap-1 text-[11px]">
                  <span className="text-slate-500">Job ID:</span>
                  <span className="font-extrabold text-slate-900">{activeBatchObj.job.id}</span>
                  <span className="text-slate-500">Product:</span>
                  <span className="font-bold text-slate-900">{activeBatchObj.job.product}</span>
                  <span className="text-slate-500">Pre-defined Brand:</span>
                  <span className="font-black text-teal-800 bg-teal-50 border border-teal-200 px-1.5 py-0.5 rounded text-[10px] w-fit">
                    {activeBatchObj.job.targetGlueBrand || 'Pidilite W-10 (Food Grade Adhesive)'}
                  </span>
                </div>
              </div>

              <div className="bg-teal-50/70 p-3.5 rounded-xl border border-teal-300 space-y-1.5">
                <label className="text-xs font-black text-teal-950 uppercase flex items-center gap-1.5">
                  <span>Enter Actual Glue Consumed (KG) *:</span>
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={actualGlueConsumed}
                    onChange={(e) => setActualGlueConsumed(e.target.value)}
                    placeholder="e.g. 12.5"
                    className="w-full px-3 py-2 bg-white border border-teal-400 rounded-lg text-sm font-black text-teal-950 outline-none focus:border-teal-600 shadow-2xs"
                  />
                  <span className="text-xs font-black text-teal-900 shrink-0 bg-teal-200/80 px-2.5 py-2 rounded-lg border border-teal-300">
                    KG
                  </span>
                </div>
                <p className="text-[10px] text-teal-800 m-0 font-medium leading-normal">
                  💡 This is read-only pre-filled specification. Operator only inputs actual consumption weight.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowSpecModal(false)}
                className="px-4 py-2 text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl cursor-pointer"
              >
                Close & Finish Later
              </button>
              <button
                type="button"
                onClick={() => {
                  const val = parseFloat(actualGlueConsumed) || 0;
                  if (val <= 0) {
                    showToast('error', '⚠️ Please enter a valid quantity of glue consumed!');
                    return;
                  }
                  const brandToDeduct = activeBatchObj.job.targetGlueBrand || 'Pidilite W-10 (Food Grade Adhesive)';

                  const updatedJobs = jobs.map((j) => {
                    if (j.id !== activeBatchObj.job.id) return j;
                    return {
                      ...j,
                      glueUsageKg: val,
                      glueBrand: brandToDeduct,
                      runningBatches: (j.runningBatches || []).map((b) => {
                        if (b.batchId !== activeBatchObj.batch.batchId) return b;
                        return {
                          ...b,
                          glueBrand: brandToDeduct,
                          glueUsageKg: val
                        };
                      })
                    };
                  });

                  onSaveState({
                    ...state,
                    jobs: updatedJobs
                  });

                  setShowSpecModal(false);
                  showToast('success', `✅ Adhesive Specification Saved: ${brandToDeduct} (${val} KG).`);
                }}
                className="px-4 py-2 text-xs font-extrabold text-white bg-teal-600 hover:bg-teal-700 rounded-xl cursor-pointer shadow-xs flex items-center gap-1"
              >
                <Check className="w-4 h-4" /> Save Specification & Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Option B Surplus Allocation Modal */}
      {showSurplusModal && surplusData && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-5 space-y-4 shadow-2xl border border-blue-200 animate-in fade-in duration-200">
            <div className="flex items-center gap-2.5 border-b border-blue-100 pb-3">
              <Box className="w-6 h-6 text-blue-600" />
              <div>
                <h3 className="text-sm font-extrabold text-blue-950 m-0 uppercase tracking-wide">
                  Surplus Quantity Detected (अतिरिक्त माल वितरण)
                </h3>
                <p className="text-[11px] text-slate-500 m-0">
                  Target: {surplusData.targetQty.toLocaleString()} Pcs | Produced: {surplusData.cumulativeOutputPieces.toLocaleString()} Pcs
                </p>
              </div>
            </div>

            <div className="bg-blue-50 border border-blue-200 rounded-xl p-3.5 space-y-2.5">
              <div className="flex justify-between items-center text-xs">
                <span className="font-bold text-slate-700">Excess Surplus Pieces:</span>
                <span className="font-black text-blue-800 text-sm">{surplusData.surplusPcs.toLocaleString()} Pcs</span>
              </div>
              <div className="flex justify-between items-center text-xs border-t border-blue-100 pt-2">
                <span className="font-bold text-slate-700">Estimated Cutting Crates:</span>
                <span className="font-black text-blue-800 text-sm">{surplusData.surplusCrates} Crates</span>
              </div>
            </div>

            <div className="space-y-2">
              <span className="block font-bold text-xs text-slate-700 uppercase">
                Choose Surplus Allocation Strategy (अतिरिक्त माल कहा डाले?):
              </span>

              <div className="space-y-2">
                {/* Option 1: Give to current customer */}
                <label className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition ${
                  selectedSurplusOption === 'current_customer'
                    ? 'border-blue-500 bg-blue-50/40 text-blue-950'
                    : 'border-slate-200 hover:border-slate-300 bg-white text-slate-700'
                }`}>
                  <input
                    type="radio"
                    name="surplusOption"
                    value="current_customer"
                    checked={selectedSurplusOption === 'current_customer'}
                    onChange={() => setSelectedSurplusOption('current_customer')}
                    className="mt-0.5 text-blue-600 focus:ring-blue-500"
                  />
                  <div className="text-xs">
                    <span className="block font-extrabold">Keep with Current Customer ({activeBatchObj?.job.customerName || 'This Job'})</span>
                    <span className="block text-[10px] text-slate-500 font-medium">Add all pieces to this job's forming inventory (will become extra available cut crates).</span>
                  </div>
                </label>

                {/* Option 2: Transfer to Next Customer */}
                {jobs.filter(j => j.parentJobId === surplusData.parentJobId && j.id !== surplusData.childJobId).length > 0 && (
                  <label className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition ${
                    selectedSurplusOption === 'next_customer'
                      ? 'border-blue-500 bg-blue-50/40 text-blue-950'
                      : 'border-slate-200 hover:border-slate-300 bg-white text-slate-700'
                }`}>
                    <input
                      type="radio"
                      name="surplusOption"
                      value="next_customer"
                      checked={selectedSurplusOption === 'next_customer'}
                      onChange={() => setSelectedSurplusOption('next_customer')}
                      className="mt-0.5 text-blue-600 focus:ring-blue-500"
                    />
                    <div className="text-xs flex-1">
                      <span className="block font-extrabold">Transfer to Next Sibling Job (अगले कस्टमर के खाते में डालें)</span>
                      <span className="block text-[10px] text-slate-500 font-medium">Deduct surplus from current run, and directly top-up the next customer's cutting stock.</span>
                      
                      {selectedSurplusOption === 'next_customer' && (
                        <div className="mt-2.5 space-y-1 animate-in slide-in-from-top-1 duration-150">
                          <span className="block text-[10px] font-bold text-slate-500 uppercase">Select Target Sibling Job:</span>
                          <select
                            value={targetNextJobId}
                            onChange={(e) => setTargetNextJobId(e.target.value)}
                            className="w-full px-2.5 py-1.5 bg-white border border-blue-300 rounded-md text-xs font-bold text-slate-800"
                          >
                            {jobs
                              .filter(j => j.parentJobId === surplusData.parentJobId && j.id !== surplusData.childJobId)
                              .map(j => (
                                <option key={j.id} value={j.id}>
                                  {j.id} - Customer: {j.customerName || 'N/A'} (Req: {j.targetQuantity?.toLocaleString()} Pcs)
                                </option>
                              ))}
                          </select>
                        </div>
                      )}
                    </div>
                  </label>
                )}

                {/* Option 3: Move to Buffer Stock */}
                <label className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition ${
                  selectedSurplusOption === 'buffer'
                    ? 'border-blue-500 bg-blue-50/40 text-blue-950'
                    : 'border-slate-200 hover:border-slate-300 bg-white text-slate-700'
                }`}>
                  <input
                    type="radio"
                    name="surplusOption"
                    value="buffer"
                    checked={selectedSurplusOption === 'buffer'}
                    onChange={() => setSelectedSurplusOption('buffer')}
                    className="mt-0.5 text-blue-600 focus:ring-blue-500"
                  />
                  <div className="text-xs">
                    <span className="block font-extrabold">Move to Buffer Stock (बफर स्टॉक में डालें)</span>
                    <span className="block text-[10px] text-slate-500 font-medium">Create a separate parent buffer WIP Lot for warehouse stock, which can be claimed later.</span>
                  </div>
                </label>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => setShowSurplusModal(false)}
                className="px-4 py-2 border border-slate-300 rounded-xl font-bold text-slate-600 hover:bg-slate-50 transition cursor-pointer"
              >
                Go Back / Edit Counts
              </button>
              <button
                type="button"
                onClick={handleConfirmSurplusDistribution}
                className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-extrabold transition shadow-sm cursor-pointer flex items-center gap-1"
              >
                <Check className="w-4 h-4" /> Save & Allocate Surplus
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Completed Cutting Entry Modal */}
      {editingCompletedJob && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEditedCuttingJob}
            className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl border border-slate-200 animate-in fade-in duration-150"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <Pencil className="w-5 h-5 text-amber-600" />
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900 m-0">Edit Completed Cutting Entry</h3>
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
                <label className="block font-bold text-slate-700 mb-1">Avail. Cut Crates (Forming Queue)</label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  value={editAvailCutCrates}
                  onChange={(e) => setEditAvailCutCrates(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg font-bold text-slate-900 outline-none focus:border-teal-500"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Total Cut Blanks (Pcs)</label>
                <input
                  type="number"
                  min="0"
                  value={editTotalCutPieces}
                  onChange={(e) => setEditTotalCutPieces(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg font-bold text-slate-900 outline-none focus:border-teal-500"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Material Scrap (KG)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={editCutScrapKg}
                  onChange={(e) => setEditCutScrapKg(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg font-bold text-slate-900 outline-none focus:border-teal-500"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Rejected Blanks (Pcs)</label>
                <input
                  type="number"
                  min="0"
                  value={editCutRejectedPcs}
                  onChange={(e) => setEditCutRejectedPcs(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg font-bold text-slate-900 outline-none focus:border-teal-500"
                />
              </div>
              <div className="col-span-2">
                <label className="block font-bold text-slate-700 mb-1">Glue Used (KG)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={editGlueUsageKg}
                  onChange={(e) => setEditGlueUsageKg(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg font-bold text-slate-900 outline-none focus:border-teal-500"
                />
              </div>
              <div className="col-span-2">
                <label className="block font-bold text-slate-700 mb-1">Remark / Lot Note</label>
                <input
                  type="text"
                  value={editCutRemark}
                  onChange={(e) => setEditCutRemark(e.target.value)}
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
