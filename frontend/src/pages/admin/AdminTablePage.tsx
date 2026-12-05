import React, { useEffect, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { tableApi } from '../../api/tableApi';
import axiosClient, { getApiErrorMessage } from '../../api/axiosClient';
import toast from 'react-hot-toast';
import { Table, tableStatusOf, TableStatus } from '../../types';
import { useTablesLive } from '../../hooks/useTablesLive';
import { ui } from '../../utils/swalHelper';
import { RefreshCw, LayoutGrid, Layers, Sparkles, CalendarCheck, CalendarX, DoorOpen, Users } from 'lucide-react';

const STATUS_STYLE: Record<TableStatus, { label: string; chip: string; dot: string }> = {
  AVAILABLE: { label: 'Available', chip: 'bg-emerald-50 text-emerald-700 border-emerald-200', dot: 'bg-emerald-500' },
  BOOKED: { label: 'Booked', chip: 'bg-rose-50 text-rose-700 border-rose-200', dot: 'bg-rose-500' },
  OCCUPIED: { label: 'Occupied', chip: 'bg-amber-50 text-amber-700 border-amber-200', dot: 'bg-amber-500' },
};
import { jsPDF } from "jspdf";
import Restaurant3DFloorPlan from '../../components/3d/Restaurant3DFloorPlan';
import { BRAND } from '../../components/brand/BrandLogo';


export default function AdminTablePage() {
  const [tables, setTables] = useState<Table[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedQR, setSelectedQR] = useState<Table | null>(null);
  const [viewMode, setViewMode] = useState<'3d' | 'grid'>('3d');
  const [regeneratingAll, setRegeneratingAll] = useState(false);
  const [regeneratingIds, setRegeneratingIds] = useState<Set<string>>(new Set());
  const [qrTimestamps, setQrTimestamps] = useState<Record<string, number>>({});

  // Modals
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);

  const [newTable, setNewTable] = useState({ name: '', capacity: 4 });
  const [editingTable, setEditingTable] = useState<Table | null>(null);

  // Dynamic frontend URL: on localhost, prioritize local network IP so phone cameras scanning the screen can connect!
  // Public URL guests reach (set VITE_FRONTEND_URL to a LAN/public address so phones can scan QR codes)
  const frontendUrl = (import.meta.env.VITE_FRONTEND_URL as string) || window.location.origin;

  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    fetchData();
  }, []);

  // Live: guests sitting down / checking out elsewhere refresh this page automatically
  useTablesLive(() => fetchData(true), 20000);

  const withBusy = async (id: string, work: () => Promise<void>) => {
    setBusyIds((prev) => new Set(prev).add(id));
    try {
      await work();
    } finally {
      setBusyIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  };

  /** Book / unbook a free table */
  const handleToggleBooked = (table: Table) =>
    withBusy(table.id, async () => {
      const book = tableStatusOf(table) !== 'BOOKED';
      try {
        await tableApi.setReserved(table.id, book);
        toast.success(book ? `${table.name} marked as booked` : `${table.name} is free for guests`);
        await fetchData(true);
      } catch (error) {
        toast.error(getApiErrorMessage(error, 'Could not update the table'));
      }
    });

  /** Close the open session (guests logged out) and clear any booking */
  const handleRelease = async (table: Table) => {
    const order = table.openSession?.order;
    const unpaid = order && !['COMPLETED', 'CANCELLED'].includes(order.status);
    const result = await ui.confirmAction(
      `Release ${table.name}?`,
      unpaid
        ? 'This table has an order that is not paid yet. Releasing logs the guests out and frees the table. Only do this if they have left or paid at the counter.'
        : 'Guests at this table will be logged out and the table becomes available.',
      'Release table'
    );
    if (!result.isConfirmed) return;
    await withBusy(table.id, async () => {
      try {
        await tableApi.releaseTable(table.id);
        toast.success(`${table.name} is free`);
        await fetchData(true);
      } catch (error) {
        toast.error(getApiErrorMessage(error, 'Could not release the table'));
      }
    });
  };

  const handleReleaseAll = async () => {
    const stuck = tables.filter((t) => tableStatusOf(t) !== 'AVAILABLE');
    if (stuck.length === 0) return toast.success('All tables are already free');
    const result = await ui.confirmAction(
      `Free all ${stuck.length} tables?`,
      'Every open table session is closed (guests logged out) and every booking is cleared.',
      'Free all tables'
    );
    if (!result.isConfirmed) return;
    let ok = 0;
    for (const t of stuck) {
      try {
        await tableApi.releaseTable(t.id);
        ok++;
      } catch {
        /* reported below */
      }
    }
    toast[ok === stuck.length ? 'success' : 'error'](`${ok} of ${stuck.length} tables freed`);
    fetchData(true);
  };

  const fetchData = async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const tableRes = await tableApi.getTables();
      const raw = (tableRes as any).data?.data || (tableRes as any).data || tableRes;
      const tablesList = Array.isArray(raw) ? raw : [];
      setTables(tablesList);
    } catch (error) {
      toast.error(getApiErrorMessage(error, "Failed to load tables"));
      setTables([]);
    } finally {
      setLoading(false);
    }
  };

  const handleAddTable = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await tableApi.createTable(newTable.name, newTable.capacity);
      setIsAddModalOpen(false);
      setNewTable({ name: '', capacity: 4 });
      ui.alertSuccess("Table added successfully");
      fetchData();
    } catch (err) {
      ui.alertError("Failed to add table");
    }
  };

  const handleUpdateTable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTable) return;
    try {
      await tableApi.updateTable(editingTable.id, {
        name: editingTable.name,
        capacity: editingTable.capacity,
        isActive: editingTable.isActive,
      });
      setIsEditModalOpen(false);
      ui.alertSuccess("Table updated successfully");
      fetchData();
    } catch (err) {
      ui.alertError("Failed to update table");
    }
  };

  const handleDeleteTable = async (id: string) => {
    const confirm = await ui.confirmDelete("Delete this table?", "This action cannot be undone.");
    if (confirm.isConfirmed) {
      try {
        await tableApi.deleteTable(id);
        ui.alertSuccess("Table deleted successfully");
        fetchData();
      } catch (error) {
        ui.alertError("Failed to delete table");
      }
    }
  }

  const handleRegenerateQR = async (id: string) => {
    setRegeneratingIds(prev => new Set(prev).add(id));
    try {
      await tableApi.regenerateTableQR(id);

      // Update timestamp to force QR re-render
      setQrTimestamps(prev => ({ ...prev, [id]: Date.now() }));

      ui.alertSuccess("QR code regenerated successfully");
      fetchData(); // Refresh to get new QR
    } catch (error) {
      console.error(`[Frontend] Failed to regenerate QR:`, error);
      ui.alertError("Failed to regenerate QR code");
    } finally {
      setRegeneratingIds(prev => {
        const newSet = new Set(prev);
        newSet.delete(id);
        return newSet;
      });
    }
  };

  const handleRegenerateAllQRs = async () => {
    const confirm = await ui.confirmDelete(
      "Regenerate ALL QR Codes?",
      "This will invalidate all existing QR codes. Customers will need to scan the new codes."
    );

    if (confirm.isConfirmed) {
      setRegeneratingAll(true);
      try {
        const result = await tableApi.regenerateAllQRs();

        // Update timestamps for all tables to force re-render
        const newTimestamps: Record<string, number> = {};
        tables.forEach(table => {
          newTimestamps[table.id] = Date.now();
        });
        setQrTimestamps(newTimestamps);

        ui.alertSuccess((result as any).data.message || "All QR codes regenerated successfully");
        fetchData(); // Refresh all tables
      } catch (error) {
        console.error(`[Frontend] Failed to regenerate all QR codes:`, error);
        ui.alertError("Failed to regenerate QR codes");
      } finally {
        setRegeneratingAll(false);
      }
    }
  };

  const handleDownloadAllPDF = async () => {
    if (tables.length === 0) {
      ui.alertError("No tables to download");
      return;
    }

    const confirm = await ui.confirmAction(
      "Download All QRs?",
      `This will generate a PDF with ${tables.length} pages.`,
      "Download"
    );

    if (!confirm.isConfirmed) return;

    setLoading(true);
    try {
      // Fetch pre-generated QR images from backend
      const res = await tableApi.getAllQRImages();
      console.log('DEBUG: getAllQRImages response:', res);
      
      const qrData = (res as any).data?.data || (res as any).data || [];
      console.log('DEBUG: Parsed qrData:', qrData);

      if (!qrData || qrData.length === 0) {
        console.error('DEBUG: No QR data found. key check:', Object.keys(res));
        throw new Error("No QR data received from server");
      }

      const doc = new jsPDF();
      const width = doc.internal.pageSize.getWidth();
      const height = doc.internal.pageSize.getHeight();

      qrData.forEach((item: any, index: number) => {
        if (index > 0) doc.addPage();

        // Title: Table Name
        doc.setFontSize(24);
        doc.text(item.name, width / 2, 40, { align: 'center' });

        // Subtitle: Capacity
        doc.setFontSize(14);
        doc.setTextColor(100);
        doc.text(`Capacity: ${item.capacity}`, width / 2, 50, { align: 'center' });

        // QR Image from Data URL
        if (item.qrDataUrl) {
          const qrSize = 100;
          doc.addImage(item.qrDataUrl, 'PNG', (width - qrSize) / 2, 60, qrSize, qrSize);
        }

        // Footer
        doc.setFontSize(10);
        doc.setTextColor(150);
        doc.text("Scan to order", width / 2, height - 20, { align: 'center' });
      });

      doc.save("All_Tables_QR.pdf");
      ui.alertSuccess("PDF Downloaded successfully");

    } catch (error: any) {
      console.error("PDF Gen Error Full:", error);
      ui.alertError(`Failed to generate PDF: ${error.message}`);
    } finally {
      setLoading(false);
    }
  };

  if (loading) return (
    <div className="p-6 flex justify-center items-center min-h-[400px]">
      <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-orange-600"></div>
    </div>
  );

  return (
    <div className="bg-white rounded-xl shadow-sm p-6 min-h-[80vh]">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-6 gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-800">Table & QR Management</h1>
          <p className="text-gray-500 text-sm mt-1">Manage restaurant layout, 3D floor map, QR codes and table status</p>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <button
             onClick={handleDownloadAllPDF}
             className="flex items-center gap-2 bg-gray-800 text-white px-4 py-2.5 rounded-xl hover:bg-gray-900 transition-all font-medium shadow-sm hover:shadow-md text-sm"
          >
             <span>Download All QR (PDF)</span>
          </button>
          <button
            onClick={handleRegenerateAllQRs}
            disabled={regeneratingAll}
            className="flex items-center gap-2 bg-blue-600 text-white px-4 py-2.5 rounded-xl hover:bg-blue-700 transition-all font-medium shadow-sm hover:shadow-md disabled:opacity-50 disabled:cursor-not-allowed text-sm"
          >
            <RefreshCw size={16} className={regeneratingAll ? 'animate-spin' : ''} />
            <span>{regeneratingAll ? 'Regenerating...' : 'Regenerate All'}</span>
          </button>
          <button
            onClick={() => setIsAddModalOpen(true)}
            className="flex items-center gap-2 bg-orange-600 text-white px-4 py-2.5 rounded-xl hover:bg-orange-700 transition-all font-medium shadow-sm hover:shadow-md text-sm"
          >
            <span>+ Add Table</span>
          </button>
        </div>
      </div>

      {/* View Mode Toggle Switcher */}
      <div className="flex items-center gap-2 mb-6 p-1 bg-gray-100 rounded-2xl w-fit border border-gray-200/80">
        <button
          onClick={() => setViewMode('3d')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all ${
            viewMode === '3d'
              ? 'bg-white text-orange-600 shadow-sm border border-gray-200/60'
              : 'text-gray-500 hover:text-gray-800'
          }`}
        >
          <Layers size={16} />
          <span>3D Interactive Floor Map (Three.js)</span>
        </button>
        <button
          onClick={() => setViewMode('grid')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all ${
            viewMode === 'grid'
              ? 'bg-white text-gray-900 shadow-sm border border-gray-200/60'
              : 'text-gray-500 hover:text-gray-800'
          }`}
        >
          <LayoutGrid size={16} />
          <span>2D Cards View ({tables.length})</span>
        </button>
      </div>

      {/* Live availability: book / unbook / release */}
      <section className="mb-6 bg-white rounded-2xl border border-gray-200 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-base font-black text-gray-900">Table availability</h2>
            <p className="text-xs text-gray-500">Guests see this live on the floor plan. Booked and occupied tables cannot be picked.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
            {(['AVAILABLE', 'BOOKED', 'OCCUPIED'] as TableStatus[]).map((st) => (
              <span key={st} className={`px-2.5 py-1 rounded-full border ${STATUS_STYLE[st].chip}`}>
                {tables.filter((t) => t.isActive && tableStatusOf(t) === st).length} {STATUS_STYLE[st].label}
              </span>
            ))}
            <button
              onClick={handleReleaseAll}
              className="px-3 py-1.5 rounded-lg bg-gray-900 text-white hover:bg-gray-800 transition-colors"
            >
              Free all tables
            </button>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5">
          {tables.map((table) => {
            const st = table.isActive ? tableStatusOf(table) : null;
            const busy = busyIds.has(table.id);
            return (
              <div key={table.id} className="flex items-center gap-3 rounded-xl border border-gray-100 bg-gray-50/60 px-3 py-2.5">
                <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${st ? STATUS_STYLE[st].dot : 'bg-gray-300'}`} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-gray-900 truncate">{table.name}</p>
                  <p className="text-[11px] text-gray-500 flex items-center gap-1">
                    <Users size={11} /> {table.capacity} seats · {st ? STATUS_STYLE[st].label : 'Stopped (hidden from guests)'}
                  </p>
                </div>
                {st === 'OCCUPIED' ? (
                  <button
                    disabled={busy}
                    onClick={() => handleRelease(table)}
                    className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-100 text-amber-800 text-xs font-bold hover:bg-amber-200 disabled:opacity-50"
                  >
                    <DoorOpen size={13} /> Release
                  </button>
                ) : st ? (
                  <button
                    disabled={busy}
                    onClick={() => handleToggleBooked(table)}
                    className={`shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold disabled:opacity-50 ${
                      st === 'BOOKED' ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200' : 'bg-rose-100 text-rose-700 hover:bg-rose-200'
                    }`}
                  >
                    {st === 'BOOKED' ? <><CalendarX size={13} /> Unbook</> : <><CalendarCheck size={13} /> Book</>}
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>
      </section>

      {/* Conditional View: 3D Floor Plan vs 2D Cards Grid */}
      {viewMode === '3d' && (
        <div className="mb-8">
          <Restaurant3DFloorPlan
            tables={tables}
            defaultView="iso"
            onSelectTable={(table) => setSelectedQR(table)}
          />
        </div>
      )}

      <div className={`grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6 ${viewMode === '3d' ? 'hidden' : ''}`}>
        {tables.map((table) => (
          <div key={table.id} className="bg-white rounded-xl border border-gray-200 p-5 flex flex-col hover:shadow-lg transition-all group relative overflow-hidden">
            {/* Status Badge */}
            <div className="absolute top-4 right-4 z-10">
              <span className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wide shadow-sm ${table.isActive ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'
                }`}>
                {table.isActive ? 'Active' : 'Stopped'}
              </span>
            </div>

            <div className="flex flex-col items-center mb-6 mt-2">
              <div
                className="w-32 h-32 bg-white rounded-xl border-2 border-dashed border-gray-200 p-2 mb-4 group-hover:border-orange-200 transition-colors cursor-pointer"
                onClick={() => setSelectedQR(table)}
              >
                <QRCodeSVG
                  id={`qr-table-${table.id}`}
                  value={`${table.qrCodeUrl || `${frontendUrl}/?tableId=${table.id}`}${qrTimestamps[table.id] ? `&t=${qrTimestamps[table.id]}` : ''}`}
                  size={100}
                  className="w-full h-full"
                  level="M"
                />
              </div>
              <h3 className="text-xl font-bold text-gray-900">{table.name}</h3>
              <p className="text-gray-500 text-sm font-medium mt-1">Capacity: {table.capacity} people</p>
            </div>

            <div className="grid grid-cols-2 gap-3 mt-auto pt-4 border-t border-gray-100">
              <button
                onClick={() => {
                  setEditingTable(table);
                  setIsEditModalOpen(true);
                }}
                className="px-3 py-2 rounded-lg bg-gray-50 text-gray-700 font-medium text-sm hover:bg-gray-100 transition-colors"
              >
                Configure
              </button>
              <button
                onClick={() => handleDeleteTable(table.id)}
                className="px-3 py-2 rounded-lg bg-red-50 text-red-600 font-medium text-sm hover:bg-red-100 transition-colors"
              >
                Delete
              </button>
            </div>

            <button
              onClick={() => handleRegenerateQR(table.id)}
              disabled={regeneratingIds.has(table.id)}
              className="w-full mt-3 px-3 py-2 rounded-lg bg-blue-50 text-blue-700 font-bold text-sm hover:bg-blue-100 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
            >
              <RefreshCw size={14} className={regeneratingIds.has(table.id) ? 'animate-spin' : ''} />
              {regeneratingIds.has(table.id) ? 'Regenerating...' : 'Regenerate QR'}
            </button>

            <button
              onClick={() => setSelectedQR(table)}
              className="w-full mt-2 px-3 py-2 rounded-lg bg-orange-50 text-orange-700 font-bold text-sm hover:bg-orange-100 transition-colors"
            >
              View Large QR
            </button>
          </div>
        ))}
      </div>

      {tables.length === 0 && (
        <div className="text-center py-16 text-gray-400">
          No tables yet. Add a new table.
        </div>
      )}

      {/* MODAL ADD */}
      {isAddModalOpen && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4 animate-in fade-in duration-200">
          <form onSubmit={handleAddTable} className="bg-white rounded-xl w-full max-w-md shadow-2xl p-6 relative">
            <button
              type="button"
              onClick={() => setIsAddModalOpen(false)}
              className="absolute top-4 right-4 text-gray-400 hover:text-gray-600"
            >✕</button>
            <h2 className="text-xl font-bold text-gray-800 mb-6">Add New Table</h2>
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Table Name</label>
                <input
                  className="w-full border border-gray-300 p-2.5 rounded-lg focus:ring-2 focus:ring-orange-500 outline-none"
                  placeholder="e.g. Table 01"
                  required
                  value={newTable.name}
                  onChange={e => setNewTable({ ...newTable, name: e.target.value })}
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Capacity (people)</label>
                <input
                  type="number"
                  className="w-full border border-gray-300 p-2.5 rounded-lg focus:ring-2 focus:ring-orange-500 outline-none"
                  required
                  min={1}
                  value={newTable.capacity}
                  onChange={e => setNewTable({ ...newTable, capacity: Number(e.target.value) })}
                />
              </div>
            </div>
            <div className="flex gap-3 mt-8">
              <button type="button" onClick={() => setIsAddModalOpen(false)} className="flex-1 bg-gray-100 text-gray-700 py-2.5 rounded-lg font-medium">Cancel</button>
              <button type="submit" className="flex-1 bg-orange-600 text-white py-2.5 rounded-lg font-bold hover:bg-orange-700 shadow-sm">Add Table</button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL EDIT STATUS */}
      {isEditModalOpen && editingTable && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4 animate-in fade-in duration-200">
          <form onSubmit={handleUpdateTable} className="bg-white rounded-xl w-full max-w-md shadow-2xl p-6 relative">
            <button
              type="button"
              onClick={() => setIsEditModalOpen(false)}
              className="absolute top-4 right-4 text-gray-400 hover:text-gray-600"
            >✕</button>
            <h2 className="text-xl font-bold text-gray-800 mb-2">Configure: {editingTable.name}</h2>
            <p className="text-sm text-gray-500 mb-6">Currently only status update is supported.</p>

            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Table Name</label>
                <input
                  className="w-full border border-gray-300 p-2.5 rounded-lg focus:ring-2 focus:ring-orange-500 outline-none"
                  value={editingTable.name}
                  onChange={e => setEditingTable({ ...editingTable, name: e.target.value })}
                  required
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Capacity</label>
                <input
                  type="number"
                  className="w-full border border-gray-300 p-2.5 rounded-lg focus:ring-2 focus:ring-orange-500 outline-none"
                  value={editingTable.capacity}
                  onChange={e => setEditingTable({ ...editingTable, capacity: Number(e.target.value) })}
                  required
                  min={1}
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Status</label>
                <select
                  className="w-full border border-gray-300 p-2.5 rounded-lg focus:ring-2 focus:ring-orange-500 outline-none bg-white"
                  value={editingTable.isActive ? 'true' : 'false'}
                  onChange={e => setEditingTable({ ...editingTable, isActive: e.target.value === 'true' })}
                >
                  <option value="true">Active</option>
                  <option value="false">Stopped</option>
                </select>
              </div>
            </div>

            <div className="flex gap-3 mt-8">
              <button type="button" onClick={() => setIsEditModalOpen(false)} className="flex-1 bg-gray-100 text-gray-700 py-2.5 rounded-lg font-medium">Cancel</button>
              <button type="submit" className="flex-1 bg-gray-900 text-white py-2.5 rounded-lg font-bold hover:bg-gray-800 shadow-sm">Save Changes</button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL QR LARGE */}
      {selectedQR && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4 animate-in fade-in duration-200" onClick={() => setSelectedQR(null)}>
          <div className="bg-white rounded-2xl p-8 max-w-sm w-full flex flex-col items-center shadow-2xl" onClick={e => e.stopPropagation()}>
            <h2 className="text-2xl font-bold mb-1 text-gray-900">{selectedQR.name}</h2>
            <p className="text-gray-500 mb-6 font-medium text-sm">Scan QR code to order</p>

            <div className="bg-white p-4 rounded-xl border-4 border-orange-100 mb-6">
              <QRCodeSVG
                id={`qr-${selectedQR.id}`}
                value={`${selectedQR.qrCodeUrl || `${frontendUrl}/?tableId=${selectedQR.id}`}${qrTimestamps[selectedQR.id] ? `&t=${qrTimestamps[selectedQR.id]}` : ''}`}
                size={200}
                level="H"
              />
            </div>

            <div className="flex flex-col gap-3 w-full">
              <button
                onClick={() => {
                  const svg = document.getElementById(`qr-${selectedQR.id}`);
                  if (svg) {
                    // Convert SVG to PNG for better print quality
                    const canvas = document.createElement('canvas');
                    const ctx = canvas.getContext('2d');
                    const svgData = new XMLSerializer().serializeToString(svg);
                    const img = new Image();

                    canvas.width = 800;
                    canvas.height = 800;

                    img.onload = () => {
                      ctx?.drawImage(img, 0, 0, 800, 800);
                      canvas.toBlob((blob) => {
                        if (blob) {
                          const url = URL.createObjectURL(blob);
                          const link = document.createElement("a");
                          link.href = url;
                          link.download = `QR_${selectedQR.name}.png`;
                          document.body.appendChild(link);
                          link.click();
                          document.body.removeChild(link);
                          URL.revokeObjectURL(url);
                        }
                      }, 'image/png');
                    };

                    img.src = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svgData)));
                  }
                }}
                className="w-full bg-orange-600 text-white py-3 rounded-lg font-bold shadow-sm hover:bg-orange-700 transition-colors"
              >
                Download (PNG)
              </button>
              <button
                onClick={() => {
                  const svg = document.getElementById(`qr-${selectedQR.id}`);
                  if (svg) {
                    const canvas = document.createElement('canvas');
                    const ctx = canvas.getContext('2d');
                    const svgData = new XMLSerializer().serializeToString(svg);
                    const img = new Image();

                    // High resolution for PDF
                    canvas.width = 1000;
                    canvas.height = 1000;

                    img.onload = () => {
                      ctx?.drawImage(img, 0, 0, 1000, 1000);
                      const imgData = canvas.toDataURL('image/png');

                      // Create PDF
                      const doc = new jsPDF();
                      const width = doc.internal.pageSize.getWidth();
                      const height = doc.internal.pageSize.getHeight();

                      // Title
                      doc.setFontSize(24);
                      doc.text(selectedQR.name, width / 2, 40, { align: 'center' });

                      // Instructions
                      doc.setFontSize(14);
                      doc.setTextColor(100);
                      doc.text("Scan to order", width / 2, 50, { align: 'center' });

                      // QR Image (Centered)
                      const qrSize = 100;
                      doc.addImage(imgData, 'PNG', (width - qrSize) / 2, 60, qrSize, qrSize);

                      // Footer
                      doc.setFontSize(10);
                      doc.setTextColor(150);
                      doc.text(`${BRAND.name} · Scan to order at your table`, width / 2, height - 20, { align: 'center' });

                      // Download
                      doc.save(`QR_${selectedQR.name}.pdf`);
                    };

                    img.src = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svgData)));
                  }
                }}
                className="w-full bg-red-600 text-white py-3 rounded-lg font-bold shadow-sm hover:bg-red-700 transition-colors"
              >
                Download (PDF)
              </button>
              <button
                onClick={() => setSelectedQR(null)}
                className="w-full text-gray-500 py-2 font-medium hover:text-gray-700"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
