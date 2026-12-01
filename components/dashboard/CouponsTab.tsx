"use client";

import React, { useEffect, useState } from "react";
import { collection, deleteDoc, doc, onSnapshot, serverTimestamp, setDoc, updateDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { Tag, Plus, Trash2, ToggleLeft, ToggleRight, Sparkles } from "lucide-react";
import toast from "react-hot-toast";

interface CouponDoc {
  code: string;
  type: "percent" | "fixed";
  value: number;
  minSubtotal?: number;
  maxDiscount?: number;
  maxUses?: number;
  usedCount?: number;
  expiresAt?: string | null;
  active: boolean;
  description?: string;
}

const emptyForm = {
  code: "",
  type: "percent" as "percent" | "fixed",
  value: "",
  minSubtotal: "",
  maxDiscount: "",
  maxUses: "",
  expiresAt: "",
  description: "",
};

export default function CouponsTab() {
  const [coupons, setCoupons] = useState<CouponDoc[]>([]);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const unsub = onSnapshot(
      collection(db, "coupons"),
      (snap) => {
        const list: CouponDoc[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            code: d.id,
            type: data["type"] === "percent" ? "percent" : "fixed",
            value: Number(data["value"]) || 0,
            minSubtotal: data["minSubtotal"] ? Number(data["minSubtotal"]) : undefined,
            maxDiscount: data["maxDiscount"] ? Number(data["maxDiscount"]) : undefined,
            maxUses: data["maxUses"] ? Number(data["maxUses"]) : undefined,
            usedCount: Number(data["usedCount"]) || 0,
            expiresAt: typeof data["expiresAt"] === "string" ? data["expiresAt"] : null,
            active: data["active"] !== false,
            description: typeof data["description"] === "string" ? data["description"] : "",
          };
        });
        list.sort((a, b) => a.code.localeCompare(b.code));
        setCoupons(list);
      },
      (err) => {
        console.error("Failed to load coupons:", err);
      }
    );
    return () => unsub();
  }, []);

  const handleSaveCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = form.code.trim().toUpperCase();
    if (!/^[A-Z0-9_-]{2,32}$/.test(code)) {
      toast.error("Code must be 2-32 letters, numbers, dashes, or underscores");
      return;
    }
    const value = Number(form.value);
    if (!Number.isFinite(value) || value <= 0) {
      toast.error("Enter a valid positive discount value");
      return;
    }
    if (form.type === "percent" && value > 100) {
      toast.error("Percentage discount cannot exceed 100%");
      return;
    }

    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        type: form.type,
        value,
        active: true,
        description: form.description.trim() || (form.type === "percent" ? `${value}% off` : `₦${value.toLocaleString()} off`),
        updatedAt: serverTimestamp(),
      };
      if (form.minSubtotal) payload["minSubtotal"] = Number(form.minSubtotal);
      if (form.maxDiscount) payload["maxDiscount"] = Number(form.maxDiscount);
      if (form.maxUses) payload["maxUses"] = Math.floor(Number(form.maxUses));
      if (form.expiresAt) payload["expiresAt"] = new Date(form.expiresAt).toISOString();

      await setDoc(doc(db, "coupons", code), payload, { merge: true });
      toast.success(`Coupon ${code} saved!`);
      setForm(emptyForm);
    } catch (err) {
      console.error("Error saving coupon:", err);
      toast.error("Failed to save coupon");
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (coupon: CouponDoc) => {
    try {
      await updateDoc(doc(db, "coupons", coupon.code), {
        active: !coupon.active,
        updatedAt: serverTimestamp(),
      });
      toast.success(`${coupon.code} ${coupon.active ? "disabled" : "activated"}`);
    } catch (err) {
      console.error(err);
      toast.error("Could not update coupon");
    }
  };

  const handleDelete = async (code: string) => {
    if (!confirm(`Delete promo code "${code}"?`)) return;
    try {
      await deleteDoc(doc(db, "coupons", code));
      toast.success(`Deleted ${code}`);
    } catch (err) {
      console.error(err);
      toast.error("Failed to delete coupon");
    }
  };

  return (
    <div className="space-y-8">
      {/* Create Coupon Form */}
      <form
        onSubmit={handleSaveCoupon}
        className="bg-white dark:bg-gray-900 rounded-2xl shadow-md p-6 border border-gray-100 dark:border-gray-800 space-y-5"
      >
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-blue-50 dark:bg-blue-900/30 text-blue-600 rounded-xl">
            <Plus size={20} />
          </div>
          <div>
            <h3 className="text-lg font-bold text-gray-900 dark:text-white">Create or Update Promo Code</h3>
            <p className="text-xs text-gray-500">
              Built-in fallback codes <code className="font-mono font-bold">WELCOME10</code> and{" "}
              <code className="font-mono font-bold">MOG500</code> remain active unless overridden here.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-bold uppercase text-gray-500 mb-1">Code *</label>
            <input
              type="text"
              required
              value={form.code}
              onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
              placeholder="e.g. FESTIVE15"
              className="w-full px-3 py-2.5 border border-gray-300 dark:border-gray-700 dark:bg-gray-800 rounded-xl font-mono uppercase focus:ring-2 focus:ring-blue-500 outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-bold uppercase text-gray-500 mb-1">Discount Type *</label>
            <select
              value={form.type}
              onChange={(e) => setForm({ ...form, type: e.target.value === "fixed" ? "fixed" : "percent" })}
              className="w-full px-3 py-2.5 border border-gray-300 dark:border-gray-700 dark:bg-gray-800 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none"
            >
              <option value="percent">Percentage (%)</option>
              <option value="fixed">Fixed Amount (₦)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold uppercase text-gray-500 mb-1">
              {form.type === "percent" ? "Percent Off (%) *" : "Amount Off (₦) *"}
            </label>
            <input
              type="number"
              required
              min="1"
              max={form.type === "percent" ? "100" : undefined}
              value={form.value}
              onChange={(e) => setForm({ ...form, value: e.target.value })}
              placeholder={form.type === "percent" ? "10" : "1500"}
              className="w-full px-3 py-2.5 border border-gray-300 dark:border-gray-700 dark:bg-gray-800 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-bold uppercase text-gray-500 mb-1">Min Subtotal (₦)</label>
            <input
              type="number"
              min="0"
              value={form.minSubtotal}
              onChange={(e) => setForm({ ...form, minSubtotal: e.target.value })}
              placeholder="Optional (e.g. 10000)"
              className="w-full px-3 py-2.5 border border-gray-300 dark:border-gray-700 dark:bg-gray-800 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-bold uppercase text-gray-500 mb-1">Max Discount Cap (₦)</label>
            <input
              type="number"
              min="0"
              value={form.maxDiscount}
              onChange={(e) => setForm({ ...form, maxDiscount: e.target.value })}
              placeholder="Optional cap for % codes"
              className="w-full px-3 py-2.5 border border-gray-300 dark:border-gray-700 dark:bg-gray-800 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-bold uppercase text-gray-500 mb-1">Usage Limit (Max Uses)</label>
            <input
              type="number"
              min="1"
              value={form.maxUses}
              onChange={(e) => setForm({ ...form, maxUses: e.target.value })}
              placeholder="Unlimited if blank"
              className="w-full px-3 py-2.5 border border-gray-300 dark:border-gray-700 dark:bg-gray-800 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-bold uppercase text-gray-500 mb-1">Expires At</label>
            <input
              type="date"
              value={form.expiresAt}
              onChange={(e) => setForm({ ...form, expiresAt: e.target.value })}
              className="w-full px-3 py-2.5 border border-gray-300 dark:border-gray-700 dark:bg-gray-800 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-bold uppercase text-gray-500 mb-1">Description</label>
            <input
              type="text"
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              placeholder="Shown to customers on checkout (e.g. 15% off festive sale)"
              className="w-full px-3 py-2.5 border border-gray-300 dark:border-gray-700 dark:bg-gray-800 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 px-6 py-3 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl transition disabled:opacity-50"
        >
          <Sparkles size={18} />
          {saving ? "Saving..." : "Save Promo Code"}
        </button>
      </form>

      {/* Active Coupons Table */}
      <div className="bg-white dark:bg-gray-900 rounded-2xl shadow-md overflow-hidden border border-gray-100 dark:border-gray-800">
        <div className="p-6 border-b border-gray-100 dark:border-gray-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Tag size={20} className="text-blue-600" />
            <h3 className="text-lg font-bold text-gray-900 dark:text-white">
              Custom Promo Codes ({coupons.length})
            </h3>
          </div>
        </div>

        {coupons.length === 0 ? (
          <div className="p-10 text-center text-gray-500">
            No custom Firestore coupons yet. Create one above to start running promotions.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 dark:bg-gray-800/50">
                <tr>
                  <th className="text-left py-3 px-6 font-semibold">Code</th>
                  <th className="text-left py-3 px-6 font-semibold">Discount</th>
                  <th className="text-left py-3 px-6 font-semibold">Min Order</th>
                  <th className="text-left py-3 px-6 font-semibold">Usage</th>
                  <th className="text-left py-3 px-6 font-semibold">Expires</th>
                  <th className="text-left py-3 px-6 font-semibold">Status</th>
                  <th className="text-right py-3 px-6 font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody>
                {coupons.map((c) => {
                  const isExpired = c.expiresAt ? new Date(c.expiresAt).getTime() < Date.now() : false;
                  const limitReached = Boolean(c.maxUses && (c.usedCount || 0) >= c.maxUses);
                  return (
                    <tr key={c.code} className="border-b dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-gray-800/30">
                      <td className="py-4 px-6">
                        <span className="font-mono font-bold text-blue-600 bg-blue-50 dark:bg-blue-900/30 px-2.5 py-1 rounded-lg">
                          {c.code}
                        </span>
                        {c.description && <p className="text-xs text-gray-500 mt-1">{c.description}</p>}
                      </td>
                      <td className="py-4 px-6 font-semibold">
                        {c.type === "percent" ? `${c.value}%` : `₦${c.value.toLocaleString()}`}
                        {c.maxDiscount ? (
                          <span className="block text-xs text-gray-500">Cap: ₦{c.maxDiscount.toLocaleString()}</span>
                        ) : null}
                      </td>
                      <td className="py-4 px-6">
                        {c.minSubtotal ? `₦${c.minSubtotal.toLocaleString()}` : "None"}
                      </td>
                      <td className="py-4 px-6 font-medium">
                        {c.usedCount || 0} / {c.maxUses ? c.maxUses : "∞"}
                      </td>
                      <td className="py-4 px-6 text-gray-600 dark:text-gray-400">
                        {c.expiresAt ? new Date(c.expiresAt).toLocaleDateString() : "Never"}
                      </td>
                      <td className="py-4 px-6">
                        <span
                          className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                            !c.active || isExpired || limitReached
                              ? "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300"
                              : "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300"
                          }`}
                        >
                          {!c.active ? "Disabled" : isExpired ? "Expired" : limitReached ? "Limit Reached" : "Active"}
                        </span>
                      </td>
                      <td className="py-4 px-6 text-right space-x-2">
                        <button
                          onClick={() => toggleActive(c)}
                          className="p-2 text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-900/30 rounded-lg transition"
                          title={c.active ? "Disable coupon" : "Enable coupon"}
                        >
                          {c.active ? <ToggleRight size={20} /> : <ToggleLeft size={20} />}
                        </button>
                        <button
                          onClick={() => handleDelete(c.code)}
                          className="p-2 text-red-600 hover:bg-red-50 dark:hover:bg-red-900/30 rounded-lg transition"
                          title="Delete coupon"
                        >
                          <Trash2 size={18} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
