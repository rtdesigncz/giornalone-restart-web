// src/app/settings/TvInteractiveCanvas.tsx
"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  DndContext,
  DragEndEvent,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, MoveHorizontal, MoveVertical } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  TvBrandLogoConfig,
  TvColumnSlot,
  TvColumnSlotRow,
  TvDisplayConfig,
  TvFrameConfig,
  TvSlide,
  getSlotHeightWeight,
  groupSlotsIntoRows,
} from "@/lib/tvDisplay";
import TvStageRenderer from "@/components/tv/TvStageRenderer";

export type TvEditorSelection =
  | { type: "general" }
  | { type: "logo" }
  | { type: "bar" }
  | { type: "slot"; slotId: string };

interface Props {
  previewConfig: TvDisplayConfig;
  previewSlides: TvSlide[];
  selection: TvEditorSelection;
  onSelect: (sel: TvEditorSelection) => void;
  onUpdateFrame: (updater: (prev: TvFrameConfig) => TvFrameConfig) => void;
  onUpdateBrandLogo: (updater: (prev: TvBrandLogoConfig) => TvBrandLogoConfig) => void;
}

type ColumnBlock =
  | { kind: "logo"; id: "__logo__" }
  | { kind: "row"; id: string; row: TvColumnSlotRow };

function slotLabel(slot: TvColumnSlot): string {
  if (slot.type === "text") return slot.title?.trim() ? `Testo: ${slot.title.trim().slice(0, 14)}` : "Testo";
  if (slot.type === "image") return "Immagine";
  if (slot.type === "qr") return "QR Code";
  return "Orologio";
}

function SortableColumnBlock({
  block,
  heightPct,
  isLogo,
  logoHeightPct,
  selection,
  onSelect,
}: {
  block: ColumnBlock;
  heightPct: number;
  isLogo: boolean;
  logoHeightPct: number;
  selection: TvEditorSelection;
  onSelect: (sel: TvEditorSelection) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: block.id,
  });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    ...(isLogo
      ? { height: `${logoHeightPct}%`, flexShrink: 0 }
      : { flexGrow: block.kind === "row" ? block.row.weight : 1, flexBasis: 0 }),
    zIndex: isDragging ? 40 : undefined,
  };

  if (block.kind === "logo") {
    const isSelected = selection.type === "logo";
    return (
      <div
        ref={setNodeRef}
        style={style}
        onClick={(e) => {
          e.stopPropagation();
          onSelect({ type: "logo" });
        }}
        className={cn(
          "relative w-full min-h-0 rounded-md cursor-pointer transition-all group",
          isSelected
            ? "ring-2 ring-[#21b5ba] bg-[#21b5ba]/15 shadow-sm"
            : "hover:ring-1 hover:ring-white/80 hover:bg-white/10",
          isDragging && "opacity-80 ring-2 ring-amber-400 bg-amber-400/20"
        )}
      >
        <div
          {...attributes}
          {...listeners}
          className={cn(
            "absolute top-0.5 left-0.5 z-20 inline-flex items-center gap-0.5 px-1 py-0.5 rounded bg-slate-900/85 text-white text-[8px] font-black uppercase tracking-wider cursor-grab active:cursor-grabbing transition-opacity",
            isSelected ? "opacity-100" : "opacity-0 group-hover:opacity-100"
          )}
          title="Trascina per spostare il Logo"
        >
          <GripVertical size={9} />
          Logo ({logoHeightPct}%)
        </div>
      </div>
    );
  }

  const row = block.row;
  const isPaired = row.slots.length === 2;

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        "relative w-full min-h-0 flex gap-1",
        isDragging && "opacity-85 z-40"
      )}
    >
      {/* Row Drag Handle (center-left or top-left) */}
      <div
        {...attributes}
        {...listeners}
        onClick={(e) => e.stopPropagation()}
        className="absolute -left-0.5 top-1/2 -translate-y-1/2 z-30 p-0.5 rounded bg-slate-900/85 text-white opacity-0 hover:opacity-100 group-hover/row:opacity-100 cursor-grab active:cursor-grabbing shadow-md transition-opacity"
        style={{ opacity: isDragging ? 1 : undefined }}
        title="Trascina su/giù per riordinare questa riga"
      >
        <GripVertical size={10} />
      </div>

      {row.slots.map((slot) => {
        const isSelected = selection.type === "slot" && selection.slotId === slot.id;
        return (
          <div
            key={slot.id}
            onClick={(e) => {
              e.stopPropagation();
              onSelect({ type: "slot", slotId: slot.id });
            }}
            className={cn(
              "relative flex-1 min-w-0 h-full rounded-md cursor-pointer transition-all group/slot",
              isSelected
                ? "ring-2 ring-[#21b5ba] bg-[#21b5ba]/15"
                : "hover:ring-1 hover:ring-white/80 hover:bg-white/10"
            )}
          >
            <div
              {...attributes}
              {...listeners}
              className={cn(
                "absolute top-0.5 left-0.5 z-20 inline-flex items-center gap-0.5 px-1 py-0.5 rounded bg-slate-900/85 text-white text-[8px] font-black uppercase tracking-wider max-w-[92%] truncate cursor-grab active:cursor-grabbing transition-opacity",
                isSelected ? "opacity-100" : "opacity-0 group-hover/slot:opacity-100"
              )}
              title="Clicca per modificare o trascina per riordinare"
            >
              <GripVertical size={9} className="shrink-0" />
              <span className="truncate">
                {slotLabel(slot)}
                {!isPaired ? ` · ${heightPct}%` : ""}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default function TvInteractiveCanvas({
  previewConfig,
  previewSlides,
  selection,
  onSelect,
  onUpdateFrame,
  onUpdateBrandLogo,
}: Props) {
  const stageRef = useRef<HTMLDivElement>(null);
  const colRef = useRef<HTMLDivElement>(null);

  const [dragBadge, setDragBadge] = useState<string | null>(null);
  const [stageScale, setStageScale] = useState<number>(0.35);

  // Measure actual preview box width so the 1920x1080 TV stage scales mathematically 1:1!
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const update = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 0) setStageScale(w / 1920);
    };
    update();
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  const frame = previewConfig.frame;
  const brandLogo = previewConfig.brandLogo;
  const layoutMode = frame.mode || "fullscreen";
  const sideW = Math.max(15, Math.min(36, frame.sizePercent || 22));
  const mediaW = 100 - sideW;
  const barH = Math.max(
    8,
    Math.min(28, frame.barHeightPercent ?? (layoutMode === "bar" ? 12 : frame.sizePercent ?? 18))
  );
  const mediaH = 100 - barH;
  const sideLeft = frame.sidePosition !== "right";
  const barBottom = frame.barPosition !== "top";

  const logoUrl = brandLogo.enabled !== false ? brandLogo.url || frame.logoUrl || null : null;
  const logoHeightPct = Math.max(8, Math.min(28, brandLogo.heightPercent ?? 16));
  const slots = frame.slots || [];
  const slotRows = useMemo(() => groupSlotsIntoRows(slots), [slots]);
  const clampedLogoIdx = Math.max(0, Math.min(slotRows.length, frame.logoIndex ?? 0));

  // Build ordered blocks in side column (Logo + Slot Rows)
  const columnBlocks = useMemo<ColumnBlock[]>(() => {
    const list: ColumnBlock[] = [];
    if (logoUrl && clampedLogoIdx === 0) {
      list.push({ kind: "logo", id: "__logo__" });
    }
    slotRows.forEach((row, idx) => {
      list.push({ kind: "row", id: row.key, row });
      if (logoUrl && clampedLogoIdx === idx + 1) {
        list.push({ kind: "logo", id: "__logo__" });
      }
    });
    return list;
  }, [logoUrl, clampedLogoIdx, slotRows]);

  const totalSlotWeight = useMemo(
    () => slotRows.reduce((acc, r) => acc + r.weight, 0) || 1,
    [slotRows]
  );

  const remainingForSlotsPct = logoUrl ? Math.max(20, 100 - logoHeightPct) : 100;

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 5 },
    })
  );

  // --- Drag & Drop Reordering inside Column (Slots + Logo!) ---
  const handleColumnDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const oldIndex = columnBlocks.findIndex((b) => b.id === String(active.id));
    const newIndex = columnBlocks.findIndex((b) => b.id === String(over.id));
    if (oldIndex < 0 || newIndex < 0) return;

    const reordered = arrayMove(columnBlocks, oldIndex, newIndex);
    const nextLogoIdx = reordered.findIndex((b) => b.kind === "logo");
    const nextSlots: TvColumnSlot[] = [];
    for (const blk of reordered) {
      if (blk.kind === "row") {
        nextSlots.push(...blk.row.slots);
      }
    }

    onUpdateFrame((prev) => ({
      ...prev,
      slots: nextSlots,
      ...(nextLogoIdx >= 0 ? { logoIndex: nextLogoIdx } : {}),
    }));
  };

  // --- Direct Pointer Drag-to-Resize: Column Width ---
  const startColumnWidthResize = (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const stageEl = stageRef.current;
    if (!stageEl) return;
    const rect = stageEl.getBoundingClientRect();
    const startX = e.clientX;
    const startW = sideW;

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const deltaPct = (dx / rect.width) * 100 * (sideLeft ? 1 : -1);
      const nextW = Math.max(15, Math.min(36, Math.round(startW + deltaPct)));
      setDragBadge(`Colonna laterale: ${nextW}%`);
      onUpdateFrame((prev) => ({ ...prev, sizePercent: nextW }));
    };

    const onUp = () => {
      setDragBadge(null);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  // --- Direct Pointer Drag-to-Resize: Horizontal Notice Bar Height ---
  const startBarHeightResize = (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const stageEl = stageRef.current;
    if (!stageEl) return;
    const rect = stageEl.getBoundingClientRect();
    const startY = e.clientY;
    const startH = barH;

    const onMove = (ev: PointerEvent) => {
      const dy = ev.clientY - startY;
      // If bar is on bottom, dragging UP increases bar height; if bar is on top, dragging DOWN increases bar height
      const deltaPct = (dy / rect.height) * 100 * (barBottom ? -1 : 1);
      const nextH = Math.max(8, Math.min(28, Math.round(startH + deltaPct)));
      setDragBadge(`Barra avvisi: ${nextH}%`);
      onUpdateFrame((prev) => ({ ...prev, barHeightPercent: nextH }));
    };

    const onUp = () => {
      setDragBadge(null);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  // --- Direct Pointer Drag-to-Resize: Between Two Adjacent Column Blocks ---
  const startSlotDividerResize = (
    e: React.PointerEvent,
    upperBlock: ColumnBlock,
    lowerBlock: ColumnBlock
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const colEl = colRef.current;
    if (!colEl) return;
    const rect = colEl.getBoundingClientRect();
    const startY = e.clientY;

    // Case 1: One of the blocks is the Logo -> adjust brandLogo.heightPercent
    if (upperBlock.kind === "logo" || lowerBlock.kind === "logo") {
      const logoIsUpper = upperBlock.kind === "logo";
      const startLogoH = logoHeightPct;

      const onMove = (ev: PointerEvent) => {
        const dy = ev.clientY - startY;
        const deltaPct = (dy / rect.height) * 100 * (logoIsUpper ? 1 : -1);
        const nextLogoH = Math.max(8, Math.min(28, Math.round(startLogoH + deltaPct)));
        setDragBadge(`Altezza Logo: ${nextLogoH}%`);
        onUpdateBrandLogo((prev) => ({ ...prev, heightPercent: nextLogoH }));
      };

      const onUp = () => {
        setDragBadge(null);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      return;
    }

    // Case 2: Both blocks are slot rows -> redistribute heightWeight smoothly between upper & lower
    const upperIds = new Set(upperBlock.row.slots.map((s) => s.id));
    const lowerIds = new Set(lowerBlock.row.slots.map((s) => s.id));
    const startUpperW = upperBlock.row.weight;
    const startLowerW = lowerBlock.row.weight;
    const pairSum = startUpperW + startLowerW;
    const slotsAreaHeightPx = Math.max(60, rect.height * (remainingForSlotsPct / 100));

    const onMove = (ev: PointerEvent) => {
      const dy = ev.clientY - startY;
      const deltaWeight = (dy / slotsAreaHeightPx) * totalSlotWeight;
      const minW = Math.max(6, Math.round(totalSlotWeight * 0.08));
      const nextUpperW = Math.max(minW, Math.min(pairSum - minW, Math.round(startUpperW + deltaWeight)));
      const nextLowerW = Math.max(minW, pairSum - nextUpperW);

      const upperPct = Math.round((nextUpperW / totalSlotWeight) * remainingForSlotsPct);
      const lowerPct = Math.round((nextLowerW / totalSlotWeight) * remainingForSlotsPct);
      setDragBadge(`Altezza slot: ${upperPct}% / ${lowerPct}%`);

      onUpdateFrame((prev) => ({
        ...prev,
        slots: prev.slots.map((sl) => {
          if (upperIds.has(sl.id)) return { ...sl, heightWeight: nextUpperW };
          if (lowerIds.has(sl.id)) return { ...sl, heightWeight: nextLowerW };
          return { ...sl, heightWeight: getSlotHeightWeight(sl) };
        }),
      }));
    };

    const onUp = () => {
      setDragBadge(null);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const colPadPreview = Math.max(0, Math.round((frame.columnPaddingPx ?? 14) * stageScale));
  const slotGapPreview = Math.max(0, Math.round((frame.slotGapPx ?? 12) * stageScale));

  return (
    <div className="space-y-2">
      <div
        ref={stageRef}
        className="w-full aspect-video rounded-2xl overflow-hidden border-2 border-slate-800 shadow-lg bg-black relative select-none"
      >
        {/* 1. True 1920x1080 Virtual TV Stage scaled mathematically -> 100% WYSIWYG match with /tv! */}
        <div
          style={{
            width: 1920,
            height: 1080,
            transform: `scale(${stageScale})`,
            transformOrigin: "top left",
          }}
          className="absolute top-0 left-0 pointer-events-none"
        >
          <TvStageRenderer
            config={previewConfig}
            activeSlides={previewSlides}
            safeIndex={0}
            now={new Date()}
            loaded={true}
            isPreview={true}
          />
        </div>

        {/* 2. Interactive Visual Overlay (Click-to-Select + Resize Handles + Drag & Drop!) */}
        {layoutMode === "l-frame" && (
          <div
            className="absolute inset-0 z-30 grid"
            style={{
              gridTemplateColumns: sideLeft ? `${sideW}% ${mediaW}%` : `${mediaW}% ${sideW}%`,
              gridTemplateRows: barBottom ? `${mediaH}% ${barH}%` : `${barH}% ${mediaH}%`,
            }}
          >
            {/* Media Click Area -> selects General settings */}
            <div
              style={{ gridColumn: sideLeft ? 2 : 1, gridRow: barBottom ? 1 : 2 }}
              onClick={() => onSelect({ type: "general" })}
              className={cn(
                "relative cursor-pointer transition-all group",
                selection.type === "general" && "ring-2 ring-inset ring-[#21b5ba]/80"
              )}
              title="Clicca per impostazioni generali schermo, colori e orologio"
            >
              <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/65 text-white/90 text-[9px] font-bold opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none">
                Area Slide/Video ({mediaW}% × {mediaH}%)
              </span>
            </div>

            {/* Horizontal Notice Bar Click Area */}
            <div
              style={{ gridColumn: sideLeft ? 2 : 1, gridRow: barBottom ? 2 : 1 }}
              onClick={(e) => {
                e.stopPropagation();
                onSelect({ type: "bar" });
              }}
              className={cn(
                "relative cursor-pointer transition-all group",
                selection.type === "bar"
                  ? "ring-2 ring-inset ring-[#21b5ba] bg-[#21b5ba]/15"
                  : "hover:ring-1 hover:ring-inset hover:ring-white/80"
              )}
              title="Clicca per modificare la Barra Avvisi"
            >
              <span
                className={cn(
                  "absolute top-1 right-1.5 px-1.5 py-0.5 rounded bg-slate-900/85 text-white text-[8px] font-black uppercase tracking-wider transition-opacity pointer-events-none",
                  selection.type === "bar" ? "opacity-100" : "opacity-0 group-hover:opacity-100"
                )}
              >
                Barra Avvisi ({barH}%)
              </span>

              {/* Bar Height Drag Handle */}
              <div
                onPointerDown={startBarHeightResize}
                onClick={(e) => e.stopPropagation()}
                className={cn(
                  "absolute left-0 right-0 h-3 z-40 flex items-center justify-center cursor-ns-resize group/barhandle",
                  barBottom ? "-top-1.5" : "-bottom-1.5"
                )}
                title="Trascina su/giù per cambiare l'altezza della barra avvisi"
              >
                <div className="h-1.5 w-14 rounded-full bg-[#21b5ba] shadow-md border border-white/90 flex items-center justify-center opacity-85 group-hover/barhandle:opacity-100 group-hover/barhandle:scale-110 transition-all">
                  <MoveVertical size={8} className="text-white" />
                </div>
              </div>
            </div>

            {/* Side Column Overlay (Sortable Slots + Logo + Slot Dividers + Column Width Handle) */}
            <div
              ref={colRef}
              style={{
                gridColumn: sideLeft ? 1 : 2,
                gridRow: "1 / 3",
                padding: `${colPadPreview}px`,
                gap: `${slotGapPreview}px`,
              }}
              onClick={() => onSelect({ type: "general" })}
              className="relative w-full h-full flex flex-col"
            >
              {/* Column Width Drag Handle */}
              <div
                onPointerDown={startColumnWidthResize}
                onClick={(e) => e.stopPropagation()}
                className={cn(
                  "absolute top-0 bottom-0 w-3 z-40 flex items-center justify-center cursor-ew-resize group/colhandle",
                  sideLeft ? "-right-1.5" : "-left-1.5"
                )}
                title="Trascina destra/sinistra per allargare o stringere la colonna"
              >
                <div className="w-1.5 h-14 rounded-full bg-[#21b5ba] shadow-md border border-white/90 flex items-center justify-center opacity-85 group-hover/colhandle:opacity-100 group-hover/colhandle:scale-110 transition-all">
                  <MoveHorizontal size={8} className="text-white" />
                </div>
              </div>

              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragEnd={handleColumnDragEnd}
              >
                <SortableContext
                  items={columnBlocks.map((b) => b.id)}
                  strategy={verticalListSortingStrategy}
                >
                  {columnBlocks.map((block, idx) => {
                    const nextBlock = columnBlocks[idx + 1] || null;
                    const heightPct =
                      block.kind === "logo"
                        ? logoHeightPct
                        : Math.round((block.row.weight / totalSlotWeight) * remainingForSlotsPct);

                    return (
                      <React.Fragment key={block.id}>
                        <SortableColumnBlock
                          block={block}
                          heightPct={heightPct}
                          isLogo={block.kind === "logo"}
                          logoHeightPct={logoHeightPct}
                          selection={selection}
                          onSelect={onSelect}
                        />
                        {nextBlock && (
                          <div
                            onPointerDown={(e) => startSlotDividerResize(e, block, nextBlock)}
                            onClick={(e) => e.stopPropagation()}
                            className="relative h-0 w-full z-30 flex items-center justify-center cursor-ns-resize group/div"
                            title="Trascina su/giù per ridimensionare questi due blocchi"
                          >
                            <div className="absolute -top-1.5 -bottom-1.5 left-1 right-1 flex items-center justify-center">
                              <div className="h-1 w-10 rounded-full bg-white/80 group-hover/div:bg-[#21b5ba] group-hover/div:w-16 group-hover/div:h-1.5 shadow border border-slate-900/40 transition-all" />
                            </div>
                          </div>
                        )}
                      </React.Fragment>
                    );
                  })}
                </SortableContext>
              </DndContext>
            </div>
          </div>
        )}

        {/* Bar-only Interactive Overlay */}
        {layoutMode === "bar" && (
          <div className="absolute inset-0 z-30 flex flex-col">
            <div
              style={{ order: barBottom ? 1 : 2 }}
              onClick={() => onSelect({ type: "general" })}
              className="flex-1 cursor-pointer"
              title="Clicca per impostazioni generali"
            />
            <div
              style={{ height: `${barH}%`, order: barBottom ? 2 : 1 }}
              onClick={(e) => {
                e.stopPropagation();
                onSelect({ type: "bar" });
              }}
              className={cn(
                "relative cursor-pointer transition-all",
                selection.type === "bar"
                  ? "ring-2 ring-inset ring-[#21b5ba] bg-[#21b5ba]/15"
                  : "hover:ring-1 hover:ring-inset hover:ring-white/80"
              )}
              title="Clicca per modificare la Barra Avvisi"
            >
              <div
                onPointerDown={startBarHeightResize}
                onClick={(e) => e.stopPropagation()}
                className={cn(
                  "absolute left-0 right-0 h-3 z-40 flex items-center justify-center cursor-ns-resize",
                  barBottom ? "-top-1.5" : "-bottom-1.5"
                )}
                title="Trascina su/giù per regolare l'altezza della barra"
              >
                <div className="h-1.5 w-16 rounded-full bg-[#21b5ba] shadow-md border border-white/90" />
              </div>
            </div>
          </div>
        )}

        {/* Live Floating Percentage Badge while dragging any resize handle */}
        {dragBadge && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-50 px-3 py-1 rounded-full bg-slate-900/95 text-white text-xs font-extrabold shadow-xl border border-[#21b5ba] pointer-events-none">
            {dragBadge}
          </div>
        )}
      </div>

      {/* Subtle helper tip */}
      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 flex-wrap px-0.5">
        <span>
          <strong className="text-slate-700">Clicca</strong> un blocco sull&apos;anteprima per modificarlo ·{" "}
          <strong className="text-slate-700">Trascina le maniglie azzurre</strong> per ridimensionare ·{" "}
          <strong className="text-slate-700">Trascina gli slot</strong> per cambiare ordine.
        </span>
        {layoutMode === "l-frame" && (
          <span className="font-mono text-[10px] font-bold text-slate-500">
            Colonna {sideW}% · Barra {barH}%
          </span>
        )}
      </div>
    </div>
  );
}
