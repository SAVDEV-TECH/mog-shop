"use client";
import { useEffect, useState, useCallback, useMemo, useRef } from "react";
import Image from 'next/image'
import { useAuth } from "@/context/AuthContext";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import dynamic from "next/dynamic";

const BulkProductUpload = dynamic(() => import("@/components/BulkProductUpload"), {
  ssr: false,
  loading: () => <div className="h-40 flex items-center justify-center"><div className="w-8 h-8 border-2 border-gray-200 border-t-blue-600 rounded-full animate-spin" /></div>
});
import {
  collection,
  query,
  orderBy,
  doc,
  updateDoc,
  deleteDoc,
  addDoc,
  onSnapshot,
  serverTimestamp
} from "firebase/firestore";
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { db } from "@/lib/firebase";
import { isAdmin } from "@/lib/adminAuth";
import {
  LayoutDashboard,
  Package,
  Users,
  CheckCircle2,
  DollarSign,
  ShoppingCart,
  Eye,
  Edit,
  Trash2,
  Search,
  Filter,
  Download,
  X,
  Plus,
  Save,
  Settings,
  ShieldCheck,
  Truck,
  Sparkles,
  Wallet,
  History,
  ArrowRightLeft,
  Calendar,
  Tag,
  AlertTriangle
} from "lucide-react";
const CouponsTab = dynamic(() => import("@/components/dashboard/CouponsTab"), {
  ssr: false,
  loading: () => <div className="h-40 flex items-center justify-center"><div className="w-8 h-8 border-2 border-gray-200 border-t-blue-600 rounded-full animate-spin" /></div>
});
const ProductAIAgent = dynamic(() => import("@/components/ProductAIAgent"), {
  ssr: false,
  loading: () => <div className="h-40 flex items-center justify-center"><div className="w-8 h-8 border-2 border-gray-200 border-t-blue-600 rounded-full animate-spin" /></div>
});
const CreditAIAgent = dynamic(() => import("@/components/CreditAIAgent"), {
  ssr: false,
  loading: () => <div className="h-40 flex items-center justify-center"><div className="w-8 h-8 border-2 border-gray-200 border-t-blue-600 rounded-full animate-spin" /></div>
});
import { motion, AnimatePresence } from "framer-motion";


interface Order {
  id: string;
  userId: string;
  userEmail: string;
  customerInfo: {
    fullName: string;
    email: string;
    phone: string;
    address: string;
    city: string;
    state: string;
  };
  items: Array<{
    id: string;
    name: string;
    price: number;
    quantity: number;
    image?: string;
  }>;
  subtotal: number;
  discount?: number;
  couponCode?: string | null;
  deliveryFee: number;
  total: number;
  paymentMethod: string;
  paymentReference?: string;
  stockShortfall?: boolean;
  status: string;
  createdAt: unknown;
  date?: string;
}

interface Product {
  id: string;
  name: string;
  price: number;
  stock: number;
  category: string;
  description?: string;
  image?: string;
  wholesalePrice?: number;
  minWholesaleQty?: number;
  wholesaleImageUrl?: string;
}

export default function DashboardPage() {
  const { user, loading } = useAuth();
  const router = useRouter();

  // State
  const [activeTab, setActiveTab] = useState("overview");
  const [orders, setOrders] = useState<Order[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loadingData, setLoadingData] = useState(true);
  const [mounted, setMounted] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [filterStatus, setFilterStatus] = useState("all");
  const [creditRecords, setCreditRecords] = useState<any[]>([]);
  const [creditSearchTerm, setCreditSearchTerm] = useState("");
  const [isOnline, setIsOnline] = useState(true);

  // Modals
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [showOrderModal, setShowOrderModal] = useState(false);
  const [showProductModal, setShowProductModal] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [chartDimensions, setChartDimensions] = useState({ width: 0, height: 0 });
  const chartRef = useRef<HTMLDivElement>(null);

  // Product form
  const [productForm, setProductForm] = useState({
    name: "",
    price: 0,
    wholesalePrice: 0,
    minWholesaleQty: 0,
    stock: 0,
    category: "",
    description: "",
    image: "",
    wholesaleImageUrl: ""
  });

  const handleAIProductParsed = (data: any, existingId?: string) => {
    if (existingId) {
      const existing = products.find(p => p.id === existingId);
      if (existing) {
        setEditingProduct(existing);
        setProductForm({
          name: existing.name,
          price: data.price || existing.price,
          wholesalePrice: data.wholesalePrice || existing.wholesalePrice || 0,
          minWholesaleQty: data.minWholesaleQty || existing.minWholesaleQty || 0,
          stock: existing.stock || 0,
          category: data.category || existing.category || "",
          description: data.description || existing.description || "",
          image: data.imageUrl || existing.image || "",
          wholesaleImageUrl: existing.wholesaleImageUrl || ""
        });
        setImagePreview(data.imageUrl || existing.image || "");
        setCategoryMode("select");
        setImageUploadMethod(data.imageUrl ? "url" : (existing.image ? "url" : "upload"));
        setShowProductModal(true);
        toast.success(`Found existing product: ${existing.name}. Ready to update.`);
        return;
      }
    }

    setEditingProduct(null);
    setProductForm({
      name: data.name || "",
      price: data.price || 0,
      wholesalePrice: data.wholesalePrice || 0,
      minWholesaleQty: data.minWholesaleQty || 0,
      stock: 100, // Default stock
      category: data.category || "",
      description: data.description || "",
      image: data.imageUrl ? String(data.imageUrl).trim() : "",
      wholesaleImageUrl: ""
    });
    setCategoryMode(data.category ? "select" : "create");
    setImageUploadMethod(data.imageUrl ? "url" : "upload");
    setImagePreview(data.imageUrl ? String(data.imageUrl).trim() : "");
    setShowProductModal(true);
  };

  const handleAICreditParsed = async (data: any) => {
    try {
      await addDoc(collection(db, "credits"), {
        ...data,
        createdAt: serverTimestamp(),
        status: data.balance === 0 ? "paid" : "pending"
      });
      toast.success("Debt record added to ledger!");
    } catch (error) {
      console.error("Error adding credit record:", error);
      toast.error("Failed to save credit record");
    }
  };



  
  const [productSearchTerm, setProductSearchTerm] = useState("");
  const [categoryMode, setCategoryMode] = useState<"select" | "create">("select");

  // Settings State
  const [storeSettings, setStoreSettings] = useState({
    deliveryFee: 2000,
    paystackPublicKey: "",
  });
  const [savingSettings, setSavingSettings] = useState(false);

  // Image upload state
  const [imageUploadMethod, setImageUploadMethod] = useState<"upload" | "url">("upload");
  const [uploadingImage, setUploadingImage] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedWholesaleFile, setSelectedWholesaleFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string>("");
  const [wholesaleImagePreview, setWholesaleImagePreview] = useState<string>("");
  const [uploadProgress, setUploadProgress] = useState(0);

  const setupRealtimeListeners = useCallback(() => {
    let unsubscribeOrders: (() => void) | null = null;
    let unsubscribeProducts: (() => void) | null = null;

    try {
      const ordersQuery = query(
        collection(db, "orders"),
        orderBy("createdAt", "desc")
      );

      unsubscribeOrders = onSnapshot(
        ordersQuery,
        (snapshot) => {
          const ordersData = snapshot.docs.map(doc => ({
            id: doc.id,
            ...doc.data(),
            date: doc.data()['createdAt']?.toDate().toLocaleDateString() || "N/A"
          })) as Order[];
          setOrders(ordersData);
          setLoadingData(false);
        },
        (error) => {
          console.error("Orders listener error:", error);
        }
      );

      unsubscribeProducts = onSnapshot(
        collection(db, "products"),
        (snapshot) => {
          const productsData = snapshot.docs.map(doc => {
            const data = doc.data();
            return {
              id: doc.id,
              ...data,
              image: data['image'] || data['imageUrl'] || ""
            };
          }) as Product[];
          setProducts(productsData);
        },
        (error) => {
          console.error("Products listener error:", error);
        }
      );

      // Add credits listener
      const unsubscribeCredits = onSnapshot(
        query(collection(db, "credits"), orderBy("createdAt", "desc")),
        (snapshot) => {
          const creditsData = snapshot.docs.map(doc => ({
            id: doc.id,
            ...doc.data()
          }));
          setCreditRecords(creditsData);
        },
        (error) => {
          console.error("Credits listener error:", error);
        }
      );

      // Add settings listener
      const unsubscribeSettings = onSnapshot(
        doc(db, "settings", "storeConfig"),
        (snapshot) => {
          if (snapshot.exists()) {
            setStoreSettings(snapshot.data() as any);
          }
        },
        (error) => {
          console.error("Settings listener error:", error);
        }
      );

      return () => {
        if (unsubscribeOrders) unsubscribeOrders();
        if (unsubscribeProducts) unsubscribeProducts();
        if (unsubscribeCredits) unsubscribeCredits();
        if (unsubscribeSettings) unsubscribeSettings();
      };

    } catch (error) {
      console.error("Error setting up listeners:", error);
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    if (loading) return;

    if (!user) {
      router.push("/signin");
      return;
    }

    if (!isAdmin(user.email)) {
      toast.error("Access denied. Admin only.");
      router.push("/");
      return;
    }

    setupRealtimeListeners();
    setMounted(true);

    // Monitor Firestore connection
    const checkConnection = () => {
      if (typeof window !== "undefined") {
        setIsOnline(navigator.onLine);
      }
    };
    window.addEventListener("online", checkConnection);
    window.addEventListener("offline", checkConnection);
    return () => {
      window.removeEventListener("online", checkConnection);
      window.removeEventListener("offline", checkConnection);
    };
  }, [user, loading, router, setupRealtimeListeners]);

  useEffect(() => {
    if (mounted && chartRef.current) {
      const observer = new ResizeObserver((entries) => {
        if (entries[0]) {
          const { width, height } = entries[0].contentRect;
          if (width > 0 && height > 0) {
            setChartDimensions({ width, height });
          }
        }
      });
      observer.observe(chartRef.current);
      return () => observer.disconnect();
    }
  }, [mounted]);

  useEffect(() => {
    if (products.length > 0) {
      console.log("📸 Sample product images:", products.slice(0, 3).map(p => ({
        name: p.name,
        image: p.image,
        imageType: typeof p.image
      })));
    }
  }, [products]);

  const totalRevenue = orders.reduce((sum, order) => sum + order.total, 0);
  const totalOrders = orders.length;
  const totalProducts = products.length;
  const pendingOrders = orders.filter(o => o.status === "pending").length;

  const chartData = useMemo(() => {
    const dates: Record<string, number> = {};
    const last30Days = [...Array(30)].map((_, i) => {
      const d = new Date();
      d.setDate(d.getDate() - (29 - i));
      return d.toLocaleDateString();
    });
    
    last30Days.forEach(date => dates[date] = 0);
    
    orders.forEach(order => {
      const dateKey = order.date as string;
      if (dates[dateKey] !== undefined && order.status !== 'cancelled') {
        dates[dateKey] = (dates[dateKey] || 0) + order.total;
      }
    });

    return last30Days.map(date => {
      const parts = (date || "").split('/');
      return {
        name: parts.length >= 2 ? `${parts[0]}/${parts[1]}` : date, 
        revenue: dates[date] || 0
      }
    });
  }, [orders]);

  const filteredProducts = products.filter(product => {
    return product.name.toLowerCase().includes(productSearchTerm.toLowerCase()) || 
           product.category.toLowerCase().includes(productSearchTerm.toLowerCase()) ||
           product.id.toLowerCase().includes(productSearchTerm.toLowerCase());
  });

  const filteredOrders = orders.filter(order => {
    const matchesSearch =
      order.customerInfo.fullName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      order.id.toLowerCase().includes(searchTerm.toLowerCase()) ||
      order.customerInfo.email.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesFilter = filterStatus === "all" || order.status === filterStatus;
    return matchesSearch && matchesFilter;
  });

  const updateOrderStatus = async (orderId: string, newStatus: string) => {
    try {
      const idToken = await user?.getIdToken();
      const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/status`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
        },
        body: JSON.stringify({ status: newStatus }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Failed to update order status");
      }
      toast.success(`Order updated to ${newStatus}${newStatus === "cancelled" ? " (stock restored)" : " — customer notified"}`);
      setShowOrderModal(false);
    } catch (error) {
      console.error("Error updating order:", error);
      toast.error(error instanceof Error ? error.message : "Failed to update order status");
    }
  };

  const handleMarkAsPaid = async (record: any) => {
    if (!record.id) return;
    try {
      await updateDoc(doc(db, "credits", record.id), {
        deposited: record.amountOwed || 0,
        balance: 0,
        status: "paid"
      });
      toast.success("Debt marked as paid!");
    } catch (error) {
      console.error("Error updating credit record:", error);
      toast.error("Failed to update record.");
    }
  };

  const compressImage = (file: File): Promise<File> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = (event) => {
        const img = new window.Image();
        img.src = event.target?.result as string;
        img.onload = () => {
          const canvas = document.createElement('canvas');
          const MAX_WIDTH = 800;
          const MAX_HEIGHT = 800;
          let width = img.width;
          let height = img.height;

          if (width > height) {
            if (width > MAX_WIDTH) { height *= MAX_WIDTH / width; width = MAX_WIDTH; }
          } else {
            if (height > MAX_HEIGHT) { width *= MAX_HEIGHT / height; height = MAX_HEIGHT; }
          }

          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx?.drawImage(img, 0, 0, width, height);

          canvas.toBlob((blob) => {
            if (blob) {
              resolve(new File([blob], file.name, { type: 'image/jpeg', lastModified: Date.now() }));
            } else {
              reject(new Error('Canvas to Blob conversion failed'));
            }
          }, 'image/jpeg', 0.8);
        };
        img.onerror = () => reject(new Error('Failed to load image'));
      };
      reader.onerror = reject;
    });
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (!file.type.startsWith("image/")) { toast.error("Please select an image file"); return; }
      if (file.size > 2 * 1024 * 1024) { toast.error("Image size should be less than 2MB"); return; }
      setSelectedFile(file);
      const reader = new FileReader();
      reader.onloadend = () => { setImagePreview(reader.result as string); };
      reader.readAsDataURL(file);
    }
  };

  const handleWholesaleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (!file.type.startsWith("image/")) { toast.error("Please select an image file"); return; }
      if (file.size > 2 * 1024 * 1024) { toast.error("Image size should be less than 2MB"); return; }
      setSelectedWholesaleFile(file);
      const reader = new FileReader();
      reader.onloadend = () => { setWholesaleImagePreview(reader.result as string); };
      reader.readAsDataURL(file);
    }
  };

  const uploadImage = async (file: File): Promise<string> => {
    try {
      const compressedFile = await compressImage(file);
      const cloudName = process.env['NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME'];
      const uploadPreset = process.env['NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET'] || 'mogshop_products';

      if (!cloudName) throw new Error('Cloudinary cloud name not configured.');

      const formData = new FormData();
      formData.append('file', compressedFile);
      formData.append('upload_preset', uploadPreset);
      formData.append('folder', 'mogshop/products');

      return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.upload.addEventListener('progress', (e) => {
          if (e.lengthComputable) setUploadProgress((e.loaded / e.total) * 100);
        });
        xhr.addEventListener('load', () => {
          if (xhr.status === 200) {
            try {
              const response = JSON.parse(xhr.responseText);
              setTimeout(() => setUploadProgress(0), 500);
              resolve(response.secure_url);
            } catch { reject(new Error('Failed to parse upload response')); }
          } else {
            reject(new Error(`Upload failed with status ${xhr.status}`));
          }
        });
        xhr.addEventListener('error', () => reject(new Error('Network error during upload')));
        xhr.addEventListener('abort', () => reject(new Error('Upload cancelled')));
        xhr.open('POST', `https://api.cloudinary.com/v1_1/${cloudName}/image/upload`);
        xhr.send(formData);
      });
    } catch (error) {
      setUploadProgress(0);
      throw error;
    }
  };

  const generateSlug = (name: string) =>
    name.toLowerCase().trim()
      .replace(/[^\w\s-]/g, '')
      .replace(/[\s_-]+/g, '-')
      .replace(/^-+|-+$/g, '');

  const handleSaveProduct = async () => {
    try {
      if (!productForm.name || productForm.price <= 0) {
        toast.error("Please fill in all required fields");
        return;
      }
      setUploadingImage(true);
      let imageUrl = productForm.image;
      if (imageUploadMethod === "upload" && selectedFile) {
        imageUrl = await uploadImage(selectedFile);
      }
      
      let wholesaleImageUrl = productForm.wholesaleImageUrl;
      if (imageUploadMethod === "upload" && selectedWholesaleFile) {
        wholesaleImageUrl = await uploadImage(selectedWholesaleFile);
      }
      let finalCategory = productForm.category.trim();
      if (finalCategory) {
        const normalizedInput = finalCategory.toLowerCase().replace(/s$/i, '');
        const matchingProduct = products.find(p => {
          if (!p.category) return false;
          const existingCat = p.category.trim().toLowerCase().replace(/s$/i, '');
          return existingCat === normalizedInput;
        });
        if (matchingProduct && matchingProduct.category) {
          finalCategory = matchingProduct.category;
        } else {
          finalCategory = finalCategory.charAt(0).toUpperCase() + finalCategory.slice(1);
        }
      }

      const productData = {
        name: productForm.name || "",
        price: Number(productForm.price) || 0,
        wholesalePrice: Number(productForm.wholesalePrice) || 0,
        minWholesaleQty: Number(productForm.minWholesaleQty) || 0,
        stock: Number(productForm.stock) || 0,
        category: finalCategory,
        description: productForm.description || "",
        image: imageUrl || "",
        imageUrl: imageUrl || "",
        wholesaleImageUrl: wholesaleImageUrl || "",
        slug: generateSlug(productForm.name)
      };

      if (editingProduct) {
        await updateDoc(doc(db, "products", editingProduct.id), { ...productData, updatedAt: serverTimestamp() });
        toast.success("Product updated successfully!");
      } else {
        await addDoc(collection(db, "products"), { ...productData, createdAt: serverTimestamp() });
        toast.success("Product added successfully!");
      }
      setShowProductModal(false);
      setEditingProduct(null);
      setProductForm({ name: "", price: 0, wholesalePrice: 0, minWholesaleQty: 0, stock: 0, category: "", description: "", image: "", wholesaleImageUrl: "" });
      setSelectedFile(null);
      setSelectedWholesaleFile(null);
      setImagePreview("");
      setWholesaleImagePreview("");
      setUploadProgress(0);
    } catch (error) {
      console.error("Error saving product:", error);
      toast.error("Failed to save product. Please try again.");
    } finally {
      setUploadingImage(false);
    }
  };

  const handleDeleteProduct = async (productId: string) => {
    if (!confirm("Are you sure you want to delete this product?")) return;
    try {
      await deleteDoc(doc(db, "products", productId));
      toast.success("Product deleted successfully!");
    } catch (error) {
      console.error("Error deleting product:", error);
      toast.error("Failed to delete product");
    }
  };

  const openEditProduct = (product: Product) => {
    setEditingProduct(product);
    setCategoryMode("select");
    setProductForm({
      name: product.name || "",
      price: product.price || 0,
      wholesalePrice: product.wholesalePrice || 0,
      minWholesaleQty: product.minWholesaleQty || 0,
      stock: product.stock || 0,
      category: product.category || "",
      description: product.description || "",
      image: product.image || "",
      wholesaleImageUrl: product.wholesaleImageUrl || ""
    });
    setImagePreview(product.image || "");
    setWholesaleImagePreview(product.wholesaleImageUrl || "");
    setImageUploadMethod("url");
    setShowProductModal(true);
  };

  const exportOrders = () => {
    const csv = [
      ["Order ID", "Customer", "Email", "Phone", "Total", "Status", "Payment Method", "Date"],
      ...orders.map(order => [
        order.id, order.customerInfo.fullName, order.customerInfo.email,
        order.customerInfo.phone, order.total, order.status, order.paymentMethod, order.date
      ])
    ].map(row => row.join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `mogshop-orders-${new Date().toISOString().split("T")[0]}.csv`;
    a.click();
  };

  const getStatusBadge = (status: string) => {
    const styles: { [key: string]: string } = {
      pending: "bg-yellow-100 text-yellow-800",
      paid: "bg-green-100 text-green-800",
      shipped: "bg-purple-100 text-purple-800",
      delivered: "bg-blue-100 text-blue-800",
      cancelled: "bg-red-100 text-red-800"
    };
    return styles[status] || "bg-gray-100 text-gray-800";
  };

  type IconComponent = React.ComponentType<Record<string, unknown>>;

  const StatCard: React.FC<{ icon: IconComponent; title: string; value: number | string; subtitle?: string; bgColor?: string }>
    = ({ icon: Icon, title, value, subtitle, bgColor }) => (
      <div className={`${bgColor} border border-white/40 dark:border-gray-800 rounded-3xl p-6 shadow-xl shadow-blue-900/5 transition-transform hover:scale-[1.02]`}>
        <div className="flex items-center justify-between">
          <div>
            <p className="text-xs font-black uppercase tracking-widest text-gray-500 mb-1">{title}</p>
            <h3 className="text-3xl font-black text-gray-900 dark:text-white tracking-tighter">{value}</h3>
            {subtitle && <p className="text-xs font-semibold text-gray-600 dark:text-gray-400 mt-1">{subtitle}</p>}
          </div>
          <div className="relative group">
            <div className="absolute inset-0 bg-mog blur-xl opacity-0 group-hover:opacity-20 transition-opacity duration-500" />
            <div className="relative bg-white dark:bg-gray-800 p-4 rounded-[1.5rem] shadow-lg border border-gray-100 dark:border-gray-700 transition-all duration-300 group-hover:shadow-mog/20 group-hover:-translate-y-1">
              <Icon className="text-mog" size={28} />
            </div>
          </div>
        </div>
      </div>
    );

  if (loading || loadingData) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="text-center">
          <div className="animate-spin rounded-full h-16 w-16 border-b-4 border-blue-600 mx-auto mb-4"></div>
          <p className="text-gray-600 font-medium">Loading dashboard...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-[#0a0a0a] flex text-gray-900 dark:text-gray-100 transition-colors">
      {/* Sidebar */}
      <div className="w-64 bg-gradient-to-b from-blue-900 to-blue-800 dark:from-gray-950 dark:to-gray-900 text-white p-6 shadow-xl border-r border-transparent dark:border-gray-800">
        <div className="flex items-center gap-3 mb-10">
          <div className="p-3 bg-white/10 rounded-2xl backdrop-blur-md border border-white/10 shadow-lg">
            <Package className="text-white" size={24} />
          </div>
          <div>
            <h1 className="text-2xl font-black tracking-tighter text-white">MogShop</h1>
            <p className="text-blue-300 text-[10px] font-bold uppercase tracking-widest opacity-80">Admin Center</p>
          </div>
        </div>
        <nav className="space-y-2">
          {[
            { id: "overview", icon: LayoutDashboard, label: "Overview" },
            { id: "orders", icon: ShoppingCart, label: "Orders" },
            { id: "products", icon: Package, label: "Products" },
            { id: "coupons", icon: Tag, label: "Coupons" },
            { id: "settings", icon: Settings, label: "Settings" }
          ].map(item => (
            <button
              key={item.id}
              onClick={() => setActiveTab(item.id)}
              className={`w-full flex items-center gap-4 px-5 py-4 rounded-2xl transition-all duration-300 group ${
                activeTab === item.id 
                  ? "bg-white/15 text-white shadow-lg backdrop-blur-md border border-white/10" 
                  : "text-blue-200 hover:bg-white/5 hover:text-white"
              }`}
            >
              <div className={`p-2 rounded-xl transition-all duration-300 ${
                activeTab === item.id ? "bg-white text-blue-900 shadow-inner" : "bg-blue-800/50 group-hover:bg-blue-700"
              }`}>
                <item.icon size={18} className="transition-transform group-hover:scale-110" />
              </div>
              <span className="font-bold tracking-tight">{item.label}</span>
              {activeTab === item.id && (
                <div className="ml-auto w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
              )}
            </button>
          ))}
        </nav>
        <div className="mt-8 p-4 bg-blue-700 rounded-lg">
          <p className="text-sm text-blue-200 mb-1">Logged in as</p>
          <p className="text-white font-semibold truncate">{user?.email}</p>
          <button
            onClick={() => router.push("/")}
            className="mt-3 w-full bg-blue-600 text-white py-2 rounded-lg hover:bg-blue-500 transition text-sm"
          >
            Back to Store
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 p-8 overflow-y-auto">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-3xl font-bold text-gray-800 dark:text-gray-100 mb-2">
                {activeTab.charAt(0).toUpperCase() + activeTab.slice(1)}
              </h2>
              <p className="text-gray-600 dark:text-gray-400">Welcome back, Admin!</p>
            </div>
            {!isOnline && (
              <motion.div 
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                className="flex items-center gap-2 px-4 py-2 bg-amber-50 dark:bg-amber-900/20 text-amber-600 dark:text-amber-400 rounded-xl border border-amber-200 dark:border-amber-800"
              >
                <div className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
                <span className="text-xs font-bold uppercase tracking-widest">Offline Mode</span>
              </motion.div>
            )}
          </div>

        {/* Overview Tab */}
        {activeTab === "overview" && (
          <div>
            {/* Stock Shortfall & Low-Stock Operational Alerts */}
            {(() => {
              const shortfallOrders = orders.filter((o) => o.stockShortfall && o.status !== "cancelled" && o.status !== "delivered");
              const lowStockProducts = products.filter((p) => typeof p.stock === "number" && p.stock <= 5);
              if (shortfallOrders.length === 0 && lowStockProducts.length === 0) return null;
              return (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
                  {shortfallOrders.length > 0 && (
                    <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-2xl p-4 flex items-start gap-3">
                      <AlertTriangle className="text-red-600 shrink-0 mt-0.5" size={20} />
                      <div className="flex-1">
                        <p className="font-bold text-red-800 dark:text-red-300 text-sm">
                          {shortfallOrders.length} Paid Order{shortfallOrders.length > 1 ? "s" : ""} Flagged with Stock Shortfall
                        </p>
                        <p className="text-xs text-red-700 dark:text-red-400 mt-0.5">
                          Review in Orders tab to restock or contact customer before dispatch.
                        </p>
                        <button
                          onClick={() => setActiveTab("orders")}
                          className="mt-2 text-xs font-bold text-red-700 dark:text-red-300 underline"
                        >
                          Inspect Orders →
                        </button>
                      </div>
                    </div>
                  )}
                  {lowStockProducts.length > 0 && (
                    <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-2xl p-4 flex items-start gap-3">
                      <AlertTriangle className="text-amber-600 shrink-0 mt-0.5" size={20} />
                      <div className="flex-1">
                        <p className="font-bold text-amber-900 dark:text-amber-300 text-sm">
                          {lowStockProducts.length} Product{lowStockProducts.length > 1 ? "s" : ""} Low or Out of Stock (≤ 5)
                        </p>
                        <p className="text-xs text-amber-800 dark:text-amber-400 mt-0.5 truncate">
                          {lowStockProducts.slice(0, 3).map((p) => `${p.name} (${p.stock})`).join(", ")}
                          {lowStockProducts.length > 3 ? ` +${lowStockProducts.length - 3} more` : ""}
                        </p>
                        <button
                          onClick={() => setActiveTab("products")}
                          className="mt-2 text-xs font-bold text-amber-800 dark:text-amber-300 underline"
                        >
                          Manage Inventory →
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-8">
              <StatCard icon={DollarSign} title="Total Revenue" value={`₦${totalRevenue.toLocaleString()}`} subtitle={`${totalOrders} orders`} bgColor="bg-gradient-to-br from-green-100 to-green-50" />
              <StatCard icon={ShoppingCart} title="Total Orders" value={totalOrders} subtitle={`${pendingOrders} pending`} bgColor="bg-gradient-to-br from-blue-100 to-blue-50" />
              <StatCard icon={Package} title="Products" value={totalProducts} subtitle="In catalog" bgColor="bg-gradient-to-br from-purple-100 to-purple-50" />
              <StatCard icon={Users} title="Customers" value={new Set(orders.map(o => o.userId)).size} subtitle="Unique buyers" bgColor="bg-gradient-to-br from-orange-100 to-orange-50" />
            </div>

            {/* Revenue Chart */}
            <div className="bg-white dark:bg-gray-900 rounded-3xl shadow-xl p-8 mb-8 border border-gray-100 dark:border-gray-800">
              <div className="flex items-center justify-between mb-8">
                  <h3 className="text-xl font-black text-gray-900 dark:text-white tracking-tight uppercase">Revenue Analytics</h3>
                  <div className="flex items-center gap-2">
                      <div className="w-3 h-3 rounded-full bg-blue-500" />
                      <span className="text-xs font-bold text-gray-500 uppercase tracking-widest">30-Day Outlook</span>
                  </div>
              </div>
              <div ref={chartRef} className="h-[400px] w-full min-w-0 relative">
                {mounted && chartDimensions.width > 0 && (
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={chartData}>
                      <defs>
                        <linearGradient id="colorRevenue" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#3B82F6" stopOpacity={0.1}/>
                          <stop offset="95%" stopColor="#3B82F6" stopOpacity={0}/>
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#374151" opacity={0.05} />
                      <XAxis 
                        dataKey="name" 
                        axisLine={false} 
                        tickLine={false} 
                        tick={{fill: '#6B7280', fontSize: 10, fontWeight: 700}} 
                        dy={20} 
                        minTickGap={30} 
                      />
                      <YAxis 
                        axisLine={false} 
                        tickLine={false} 
                        tick={{fill: '#6B7280', fontSize: 10, fontWeight: 700}} 
                        tickFormatter={(value: number) => `₦${(value/1000)}k`} 
                        dx={-20} 
                      />
                      <Tooltip 
                        contentStyle={{ 
                            borderRadius: '1.5rem', 
                            border: 'none', 
                            boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
                            backgroundColor: 'rgba(255, 255, 255, 0.9)',
                            padding: '1.5rem'
                        }}
                        itemStyle={{ fontWeight: 800, color: '#1E40AF' }}
                        labelStyle={{ fontWeight: 900, marginBottom: '0.5rem', color: '#111' }}
                        formatter={(value: any) => [`₦${Number(value || 0).toLocaleString()}`, 'Revenue']}
                      />
                      <Line 
                        type="monotone" 
                        dataKey="revenue" 
                        stroke="#3B82F6" 
                        strokeWidth={5} 
                        dot={{ r: 6, fill: '#3B82F6', strokeWidth: 0 }} 
                        activeDot={{ r: 10, fill: '#1d4ed8', stroke: '#fff', strokeWidth: 3 }} 
                        animationDuration={2000} 
                      />
                    </LineChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>

            <div className="bg-white dark:bg-gray-900 rounded-3xl shadow-xl p-8 border border-gray-100 dark:border-gray-800">
              <div className="flex items-center justify-between mb-8">
                <h3 className="text-xl font-black text-gray-900 dark:text-white tracking-tight uppercase">Recent Orders</h3>
                <button onClick={() => setActiveTab("orders")} className="text-sm font-black uppercase tracking-widest text-blue-600 hover:text-blue-800 transition-colors">View All Archive →</button>
              </div>
              <div className="overflow-x-auto scrollbar-hide">
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-gray-100 dark:border-gray-800">
                      <th className="text-left py-4 px-4 text-[10px] uppercase font-black tracking-widest text-gray-400">Order ID</th>
                      <th className="text-left py-4 px-4 text-[10px] uppercase font-black tracking-widest text-gray-400">Customer</th>
                      <th className="text-left py-4 px-4 text-[10px] uppercase font-black tracking-widest text-gray-400">Amount</th>
                      <th className="text-left py-4 px-4 text-[10px] uppercase font-black tracking-widest text-gray-400">Status</th>
                      <th className="text-left py-4 px-4 text-[10px] uppercase font-black tracking-widest text-gray-400">Date</th>
                    </tr>
                  </thead>
                  <tbody>
                    {orders.slice(0, 5).map(order => (
                      <tr key={order.id} className="border-b border-gray-50 dark:border-gray-800/50 hover:bg-gray-50 dark:hover:bg-gray-800/30 transition-colors group">
                        <td className="py-4 px-4 font-black text-xs text-blue-600 dark:text-blue-400 uppercase">{order.id.slice(0, 8)}</td>
                        <td className="py-3 px-4">{order.customerInfo.fullName}</td>
                        <td className="py-3 px-4 font-semibold">₦{order.total.toLocaleString()}</td>
                        <td className="py-3 px-4">
                          <span className={`px-3 py-1 rounded-full text-xs font-semibold ${getStatusBadge(order.status)}`}>{order.status}</span>
                        </td>
                        <td className="py-3 px-4 text-gray-600">{order.date}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* Orders Tab */}
        {activeTab === "orders" && (
          <div>
            <div className="bg-white rounded-lg shadow-md p-6 mb-6">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="relative">
                  <Search className="absolute left-3 top-3 text-gray-400" size={20} />
                  <input type="text" placeholder="Search orders..." value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500" />
                </div>
                <div className="relative">
                  <Filter className="absolute left-3 top-3 text-gray-400" size={20} />
                  <select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)} className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500" aria-label="Filter orders">
                    <option value="all">All Status</option>
                    <option value="pending">Pending</option>
                    <option value="paid">Paid</option>
                    <option value="processing">Processing</option>
                    <option value="shipped">Shipped</option>
                    <option value="delivered">Delivered</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                </div>
                <button onClick={exportOrders} className="flex items-center justify-center space-x-2 bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700 transition">
                  <Download size={20} /><span>Export CSV</span>
                </button>
              </div>
            </div>
            <div className="bg-white rounded-lg shadow-md overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead className="bg-gray-50">
                    <tr>
                      <th className="text-left py-4 px-6 font-semibold text-gray-700">Order ID</th>
                      <th className="text-left py-4 px-6 font-semibold text-gray-700">Customer</th>
                      <th className="text-left py-4 px-6 font-semibold text-gray-700">Items</th>
                      <th className="text-left py-4 px-6 font-semibold text-gray-700">Amount</th>
                      <th className="text-left py-4 px-6 font-semibold text-gray-700">Payment</th>
                      <th className="text-left py-4 px-6 font-semibold text-gray-700">Status</th>
                      <th className="text-left py-4 px-6 font-semibold text-gray-700">Date</th>
                      <th className="text-left py-4 px-6 font-semibold text-gray-700">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredOrders.map(order => (
                      <tr key={order.id} className="border-b hover:bg-gray-50">
                        <td className="py-4 px-6 font-medium text-blue-600">{order.id.slice(0, 8)}</td>
                        <td className="py-4 px-6">
                          <p className="font-medium">{order.customerInfo.fullName}</p>
                          <p className="text-sm text-gray-500">{order.customerInfo.email}</p>
                        </td>
                        <td className="py-4 px-6">{order.items.length}</td>
                        <td className="py-4 px-6 font-semibold">₦{order.total.toLocaleString()}</td>
                        <td className="py-4 px-6 text-sm">{order.paymentMethod === "paystack" ? "💳 Paystack" : "💵 Cash"}</td>
                        <td className="py-4 px-6">
                          <div className="flex flex-col items-start gap-1">
                            <span className={`px-3 py-1 rounded-full text-xs font-semibold ${getStatusBadge(order.status)}`}>{order.status}</span>
                            {order.stockShortfall && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-100 text-red-700">
                                <AlertTriangle size={11} /> Stock Shortfall
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-4 px-6 text-gray-600">{order.date}</td>
                        <td className="py-4 px-6">
                          <button onClick={() => { setSelectedOrder(order); setShowOrderModal(true); }} className="p-2 text-blue-600 hover:bg-blue-50 rounded-lg transition" aria-label={`View order ${order.id}`}>
                            <Eye size={18} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* Products Tab */}
        {activeTab === "products" && (
          <div>
            <div className="flex justify-between items-center mb-6">
              <div className="relative w-96">
                <Search className="absolute left-3 top-3 text-gray-400" size={20} />
                <input type="text" value={productSearchTerm} onChange={(e) => setProductSearchTerm(e.target.value)} placeholder="Search products..." className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500" />
              </div>
              <button
                onClick={() => {
                  setEditingProduct(null);
                  setProductForm({ 
                    name: "", 
                    price: 0, 
                    wholesalePrice: 0, 
                    minWholesaleQty: 0, 
                    stock: 0, 
                    category: "", 
                    description: "", 
                    image: "",
                    wholesaleImageUrl: "" 
                  });
                  setCategoryMode("select");
                  setSelectedFile(null);
                  setSelectedWholesaleFile(null);
                  setImagePreview("");
                  setWholesaleImagePreview("");
                  setImageUploadMethod("upload");
                  setUploadProgress(0);
                  setShowProductModal(true);
                }}
                className="bg-blue-600 text-white px-6 py-2 rounded-lg hover:bg-blue-700 transition flex items-center space-x-2"
              >
                <Plus size={20} /><span>Add Product</span>
              </button>
            </div>

            <div className="bg-white rounded-lg shadow-md overflow-hidden mb-8">
              <table className="w-full">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="text-left py-4 px-6 font-semibold text-gray-700">Image</th>
                    <th className="text-left py-4 px-6 font-semibold text-gray-700">Product ID</th>
                    <th className="text-left py-4 px-6 font-semibold text-gray-700">Name</th>
                    <th className="text-left py-4 px-6 font-semibold text-gray-700">Category</th>
                    <th className="text-left py-4 px-6 font-semibold text-gray-700">Price</th>
                    <th className="text-left py-4 px-6 font-semibold text-gray-700">Stock</th>
                    <th className="text-left py-4 px-6 font-semibold text-gray-700">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredProducts.map(product => (
                    <tr key={product.id} className="border-b hover:bg-gray-50">
                      <td className="py-4 px-6">
                        {product.image ? (
                          <Image
                            src={String(product.image).trim()}
                            alt={product.name}
                            width={48}
                            height={48}
                            className="object-cover rounded-lg border"
                            style={{ width: '48px', height: '48px' }}
                            unoptimized
                            onError={(e: React.SyntheticEvent<HTMLImageElement, Event>) => {
                              const target = e.currentTarget as HTMLImageElement;
                              target.onerror = null;
                              target.src = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='48' height='48' viewBox='0 0 48 48'%3E%3Crect width='48' height='48' fill='%23e5e7eb'/%3E%3C/svg%3E";
                            }}
                          />
                        ) : (
                          <div className="w-12 h-12 bg-gray-200 dark:bg-gray-800 text-gray-400 rounded-lg flex items-center justify-center"><Package size={20} /></div>
                        )}
                      </td>
                      <td className="py-4 px-6 font-medium text-blue-600">{product.id.slice(0, 8)}</td>
                      <td className="py-4 px-6 font-medium">{product.name}</td>
                      <td className="py-4 px-6">{product.category}</td>
                      <td className="py-4 px-6 font-semibold">₦{product.price.toLocaleString()}</td>
                      <td className="py-4 px-6">
                        <div className="flex flex-col gap-1">
                            <span className={`px-3 py-1 rounded-full text-[10px] font-bold w-fit ${product.stock > 20 ? "bg-green-100 text-green-800" :
                            product.stock > 10 ? "bg-yellow-100 text-yellow-800" :
                                "bg-red-100 text-red-800"
                            }`}>
                            {product.stock} in stock
                            </span>
                            {(product.wholesalePrice || product.wholesaleImageUrl) && (
                                <span className="px-3 py-1 rounded-full bg-blue-100 text-blue-700 text-[10px] font-black w-fit uppercase tracking-tighter">
                                    Wholesale Active
                                </span>
                            )}
                        </div>
                      </td>
                      <td className="py-4 px-6">
                        <div className="flex space-x-2">
                          <button onClick={() => openEditProduct(product)} className="p-2 text-blue-600 hover:bg-blue-50 rounded-lg transition" aria-label={`Edit product ${product.name}`} type="button">
                            <Edit size={18} />
                          </button>
                          <button onClick={() => handleDeleteProduct(product.id)} className="p-2 text-red-600 hover:bg-red-50 rounded-lg transition" aria-label={`Delete product ${product.name}`} type="button">
                            <Trash2 size={18} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* ✅ BulkProductUpload is placed here — inside the Products tab, below the table */}
            <BulkProductUpload products={products} />

          </div>
        )}

        {/* Credit Ledger Tab */}
        {activeTab === "credits" && (
          <div className="space-y-8">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
              <div>
                <h3 className="text-2xl font-black text-gray-900 dark:text-white tracking-tight uppercase">Credit Ledger</h3>
                <p className="text-gray-500 dark:text-gray-400 font-medium">Manage customer debts and credit sales effortlessly.</p>
              </div>
              <div className="flex items-center gap-3">
                <div className="bg-emerald-50 dark:bg-emerald-900/10 px-6 py-3 rounded-[2rem] border border-emerald-100 dark:border-emerald-800 shadow-sm">
                    <p className="text-[10px] font-black text-emerald-600 uppercase tracking-widest mb-1">Total Outstanding</p>
                    <p className="text-2xl font-black text-emerald-700 dark:text-emerald-400">
                        ₦{(creditRecords || []).reduce((sum, r) => sum + (Number(r.balance) || 0), 0).toLocaleString()}
                    </p>
                </div>
              </div>
            </div>

            <div className="bg-white dark:bg-gray-950 rounded-[2.5rem] border border-gray-200 dark:border-gray-800 shadow-xl shadow-gray-200/20 overflow-hidden">
                {/* Search */}
                <div className="p-8 border-b border-gray-100 dark:border-gray-800">
                  <div className="relative max-w-md">
                    <Search className="absolute left-5 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
                    <input 
                      type="text" 
                      placeholder="Search customer or description..." 
                      value={creditSearchTerm}
                      onChange={(e) => setCreditSearchTerm(e.target.value)}
                      className="w-full pl-14 pr-4 py-4 bg-gray-50 dark:bg-gray-900 border-none rounded-[1.5rem] focus:ring-2 focus:ring-emerald-500 transition-all outline-none text-sm font-medium"
                    />
                  </div>
                </div>

                {/* Table */}
                <div className="overflow-x-auto">
                  <table className="w-full text-left">
                    <thead>
                      <tr className="bg-gray-50/50 dark:bg-gray-900/50">
                        <th className="px-8 py-4 text-[10px] font-black text-gray-400 uppercase tracking-widest">Customer</th>
                        <th className="px-8 py-4 text-[10px] font-black text-gray-400 uppercase tracking-widest">Description</th>
                        <th className="px-8 py-4 text-[10px] font-black text-gray-400 uppercase tracking-widest">Total</th>
                        <th className="px-8 py-4 text-[10px] font-black text-gray-400 uppercase tracking-widest">Balance</th>
                        <th className="px-8 py-4 text-[10px] font-black text-gray-400 uppercase tracking-widest">Status</th>
                        <th className="px-8 py-4 text-[10px] font-black text-gray-400 uppercase tracking-widest">Date</th>
                        <th className="px-8 py-4 text-[10px] font-black text-gray-400 uppercase tracking-widest"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                      {creditRecords
                        .filter(r => 
                          r.customerName?.toLowerCase().includes(creditSearchTerm.toLowerCase()) || 
                          r.description?.toLowerCase().includes(creditSearchTerm.toLowerCase())
                        )
                        .map((record) => (
                        <tr key={record.id} className="hover:bg-gray-50/50 dark:hover:bg-gray-900/50 transition-all group">
                          <td className="px-8 py-6">
                            <div className="flex items-center gap-3">
                              <div className="w-10 h-10 bg-emerald-100 dark:bg-emerald-900/30 rounded-xl flex items-center justify-center text-emerald-600 font-bold group-hover:scale-110 transition-transform">
                                {record.customerName?.charAt(0)}
                              </div>
                              <span className="font-bold text-gray-900 dark:text-white">{record.customerName}</span>
                            </div>
                          </td>
                          <td className="px-8 py-6 text-sm text-gray-500 font-medium">{record.description}</td>
                          <td className="px-8 py-6 font-bold text-gray-900 dark:text-white">₦{record.amountOwed?.toLocaleString()}</td>
                          <td className="px-8 py-6">
                            <span className={`font-black text-lg ${record.balance > 0 ? "text-red-500" : "text-emerald-500"}`}>
                                ₦{record.balance?.toLocaleString()}
                            </span>
                          </td>
                          <td className="px-8 py-6">
                            <span className={`px-4 py-1.5 rounded-full text-[10px] font-black uppercase tracking-widest ${
                                record.balance === 0 ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"
                            }`}>
                                {record.balance === 0 ? "Paid" : "Owed"}
                            </span>
                          </td>
                          <td className="px-8 py-6 text-[10px] text-gray-400 font-black uppercase tracking-tighter">
                            {record.createdAt?.toDate ? record.createdAt.toDate().toLocaleString('en-US', { dateStyle: 'short', timeStyle: 'short' }) : new Date(record.date || Date.now()).toLocaleString('en-US', { dateStyle: 'short', timeStyle: 'short' })}
                          </td>
                          <td className="px-8 py-6 text-right">
                            {record.balance > 0 ? (
                              <button 
                                onClick={() => handleMarkAsPaid(record)}
                                className="p-2 text-emerald-600 bg-emerald-50 dark:text-emerald-400 dark:bg-emerald-900/30 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 rounded-xl font-bold text-xs flex items-center gap-2 transition-all ml-auto"
                                title="Mark as paid"
                              >
                                <CheckCircle2 size={16} /> Mark Paid
                              </button>
                            ) : null}
                          </td>
                        </tr>
                      ))}
                      {creditRecords.length === 0 && (
                        <tr>
                            <td colSpan={6} className="p-20 text-center">
                                <div className="flex flex-col items-center gap-4">
                                    <div className="w-16 h-16 bg-gray-50 dark:bg-gray-900 rounded-2xl flex items-center justify-center text-gray-300">
                                        <Wallet size={32} />
                                    </div>
                                    <div>
                                        <p className="font-bold text-gray-900 dark:text-white">No credit records yet</p>
                                        <p className="text-sm text-gray-500">Use the Mog Ledger Agent (bottom right) to record your first debt.</p>
                                    </div>
                                </div>
                            </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
            </div>
          </div>
        )}

        {/* Settings Tab */}
        {activeTab === "settings" && (
          <div className="max-w-4xl mx-auto">
            <div className="bg-white dark:bg-gray-900 rounded-[2rem] p-8 shadow-sm border border-transparent dark:border-gray-800">
              <div className="flex items-center gap-3 mb-8">
                <div className="p-3 bg-blue-100 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 rounded-2xl">
                  <Settings size={24} />
                </div>
                <div>
                  <h2 className="text-2xl font-black dark:text-white">Store Configuration</h2>
                  <p className="text-sm text-gray-500">Manage delivery charges and payment integrations</p>
                </div>
              </div>

              <div className="space-y-8">
                {/* Delivery Settings */}
                <div className="space-y-4">
                  <h3 className="text-lg font-bold flex items-center gap-2">
                    <Truck size={20} className="text-mog" />
                    Delivery Settings
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div className="space-y-2">
                      <label className="text-xs font-black uppercase tracking-widest text-gray-400 pl-1">Standard Delivery Fee (₦)</label>
                      <input
                        type="number"
                        value={storeSettings.deliveryFee}
                        onChange={(e) => setStoreSettings(prev => ({ ...prev, deliveryFee: Number(e.target.value) }))}
                        className="w-full px-4 py-4 bg-gray-50 dark:bg-gray-800 border-none rounded-2xl focus:ring-2 focus:ring-mog transition dark:text-white"
                        placeholder="e.g. 2000"
                      />
                    </div>
                  </div>
                </div>

                <div className="border-t border-gray-100 dark:border-gray-800 pt-8" />

                {/* Payment Settings */}
                <div className="space-y-4">
                  <h3 className="text-lg font-bold flex items-center gap-2">
                    <ShieldCheck size={20} className="text-blue-600" />
                    Payment Integration (Paystack)
                  </h3>
                  <div className="space-y-2">
                    <label className="text-xs font-black uppercase tracking-widest text-gray-400 pl-1">Paystack Public Key</label>
                    <input
                      type="text"
                      value={storeSettings.paystackPublicKey}
                      onChange={(e) => setStoreSettings(prev => ({ ...prev, paystackPublicKey: e.target.value }))}
                      className="w-full px-4 py-4 bg-gray-50 dark:bg-gray-800 border-none rounded-2xl focus:ring-2 focus:ring-blue-600 transition dark:text-white"
                      placeholder="pk_test_..."
                    />
                    <p className="text-[10px] text-gray-500 pl-1">Get this from your Paystack Dashboard &gt; Settings &gt; API Keys &amp; Webhooks</p>
                  </div>
                </div>

                <div className="mt-10 pt-10 border-t border-gray-100 dark:border-gray-800">
                  <button
                    onClick={async () => {
                      setSavingSettings(true);
                      try {
                        const { setDoc, doc } = await import("firebase/firestore");
                        await setDoc(doc(db, "settings", "storeConfig"), {
                          ...storeSettings,
                          updatedAt: serverTimestamp()
                        }, { merge: true });
                        toast.success("Store configuration updated successfully!");
                      } catch (error) {
                        console.error("Error saving settings:", error);
                        toast.error("Failed to save settings");
                      } finally {
                        setSavingSettings(false);
                      }
                    }}
                    disabled={savingSettings}
                    className="w-full max-w-xs py-4 bg-mog text-white font-bold rounded-[2rem] hover:scale-[1.02] active:scale-95 shadow-xl shadow-mog/20 transition flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    {savingSettings ? <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin"></div> : <><Save size={20} /> Save Configuration</>}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
        {/* Coupons Tab */}
        {activeTab === "coupons" && <CouponsTab />}
      </div>

      {/* Order Details Modal */}
      {showOrderModal && selectedOrder && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-lg max-w-2xl w-full max-h-[90vh] overflow-y-auto">
            <div className="sticky top-0 bg-white border-b p-6 flex justify-between items-center">
              <h3 className="text-2xl font-bold">Order Details</h3>
              <button onClick={() => setShowOrderModal(false)} className="text-gray-500 hover:text-gray-700" aria-label="Close order details" type="button">
                <X size={24} />
              </button>
            </div>
            <div className="p-6 space-y-6">
              {selectedOrder.stockShortfall && (
                <div className="bg-red-50 border border-red-200 text-red-800 rounded-lg p-4 flex items-start gap-3">
                  <AlertTriangle className="text-red-600 shrink-0 mt-0.5" size={20} />
                  <div className="text-sm">
                    <p className="font-bold">Stock Shortfall Warning</p>
                    <p>Stock dropped below the ordered quantity while payment was processing. Please verify inventory before shipping.</p>
                  </div>
                </div>
              )}
              <div className="grid grid-cols-2 gap-4">
                <div><p className="text-sm text-gray-600">Order ID</p><p className="font-semibold">{selectedOrder.id}</p></div>
                <div><p className="text-sm text-gray-600">Date</p><p className="font-semibold">{selectedOrder.date}</p></div>
              </div>
              <div>
                <h4 className="font-semibold mb-2">Customer Information</h4>
                <div className="bg-gray-50 p-4 rounded-lg space-y-2">
                  <p><span className="text-gray-600">Name:</span> {selectedOrder.customerInfo.fullName}</p>
                  <p><span className="text-gray-600">Email:</span> {selectedOrder.customerInfo.email}</p>
                  <p><span className="text-gray-600">Phone:</span> {selectedOrder.customerInfo.phone}</p>
                  <p><span className="text-gray-600">Address:</span> {selectedOrder.customerInfo.address}</p>
                  <p><span className="text-gray-600">City:</span> {selectedOrder.customerInfo.city}, {selectedOrder.customerInfo.state}</p>
                </div>
              </div>
              <div>
                <h4 className="font-semibold mb-2">Order Items</h4>
                <div className="space-y-2">
                  {selectedOrder.items.map((item, index) => (
                    <div key={index} className="flex justify-between items-center bg-gray-50 p-3 rounded-lg">
                      <div>
                        <p className="font-medium">{item.name}</p>
                        <p className="text-sm text-gray-600">Qty: {item.quantity} × ₦{item.price.toLocaleString()}</p>
                      </div>
                      <p className="font-semibold">₦{(item.price * item.quantity).toLocaleString()}</p>
                    </div>
                  ))}
                </div>
              </div>
              <div className="border-t pt-4 space-y-2">
                <div className="flex justify-between"><span className="text-gray-600">Subtotal:</span><span>₦{selectedOrder.subtotal.toLocaleString()}</span></div>
                {selectedOrder.discount ? (
                  <div className="flex justify-between text-emerald-600 font-medium">
                    <span>Discount{selectedOrder.couponCode ? ` (${selectedOrder.couponCode})` : ""}:</span>
                    <span>-₦{selectedOrder.discount.toLocaleString()}</span>
                  </div>
                ) : null}
                <div className="flex justify-between"><span className="text-gray-600">Delivery Fee:</span><span>₦{selectedOrder.deliveryFee.toLocaleString()}</span></div>
                <div className="flex justify-between text-xl font-bold pt-2 border-t">
                  <span>Total:</span><span className="text-green-600">₦{selectedOrder.total.toLocaleString()}</span>
                </div>
              </div>
              <div>
                <h4 className="font-semibold mb-2">Update Status (Emails Customer)</h4>
                <div className="flex flex-wrap gap-2">
                  {["pending", "paid", "processing", "shipped", "delivered", "cancelled"].map(status => (
                    <button key={status} onClick={() => updateOrderStatus(selectedOrder.id, status)}
                      className={`px-4 py-2 rounded-lg font-medium capitalize ${selectedOrder.status === status ? "bg-blue-600 text-white" : "bg-gray-200 text-gray-700 hover:bg-gray-300"}`}>
                      {status}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Product Add/Edit Modal */}
      {showProductModal && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-lg max-w-2xl w-full max-h-[90vh] overflow-y-auto">
            <div className="sticky top-0 bg-white border-b p-6 flex justify-between items-center">
              <h3 className="text-2xl font-bold">{editingProduct ? "Edit Product" : "Add New Product"}</h3>
              <button onClick={() => { setShowProductModal(false); setEditingProduct(null); }} className="text-gray-500 hover:text-gray-700" aria-label="Close product modal" type="button">
                <X size={24} />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div>
                <label className="block text-sm font-medium mb-1">Product Name *</label>
                <input type="text" value={productForm.name} onChange={(e) => setProductForm({ ...productForm, name: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500" placeholder="e.g., Wireless Headphones" />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium mb-1">Price (₦) *</label>
                  <input
                    type="number"
                    value={productForm.price === 0 ? "" : productForm.price}
                    onChange={(e) => setProductForm({ ...productForm, price: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                    placeholder="e.g. 1500"
                    min={0}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1">Stock Quantity *</label>
                  <input
                    type="number"
                    value={productForm.stock === 0 ? "" : productForm.stock}
                    onChange={(e) => setProductForm({ ...productForm, stock: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                    placeholder="e.g. 50"
                    min={0}
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium mb-1">Wholesale Price (₦)</label>
                  <input
                    type="number"
                    value={productForm.wholesalePrice === 0 ? "" : productForm.wholesalePrice}
                    onChange={(e) => setProductForm({ ...productForm, wholesalePrice: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-blue-200 dark:border-blue-900 bg-blue-50/10 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                    placeholder="Optional"
                    min={0}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1">Min. Bulk Qty</label>
                  <input
                    type="number"
                    value={productForm.minWholesaleQty === 0 ? "" : productForm.minWholesaleQty}
                    onChange={(e) => setProductForm({ ...productForm, minWholesaleQty: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-blue-200 dark:border-blue-900 bg-blue-50/10 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                    placeholder="e.g. 12"
                    min={0}
                  />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Category *</label>
                {/* Smart Category Selector */}
                {categoryMode === "select" ? (
                  <div className="flex gap-2">
                    <select
                      value={productForm.category}
                      onChange={(e) => {
                        if (e.target.value === "__create_new__") {
                          setCategoryMode("create");
                          setProductForm({ ...productForm, category: "" });
                        } else {
                          setProductForm({ ...productForm, category: e.target.value });
                        }
                      }}
                      className="flex-1 px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                    >
                      <option value="">-- Select a category --</option>
                      {Array.from(new Set(products.map(p => p.category).filter(Boolean))).sort().map(cat => (
                        <option key={cat} value={cat}>{cat}</option>
                      ))}
                      <option value="__create_new__">➕ Create new category...</option>
                    </select>
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <input
                      type="text"
                      autoFocus
                      value={productForm.category}
                      onChange={(e) => setProductForm({ ...productForm, category: e.target.value })}
                      className="flex-1 px-3 py-2 border border-blue-400 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                      placeholder="Type new category name..."
                    />
                    <button
                      type="button"
                      onClick={() => setCategoryMode("select")}
                      className="px-3 py-2 text-sm bg-gray-100 hover:bg-gray-200 rounded-lg text-gray-600 font-medium transition whitespace-nowrap"
                    >
                      ← Back
                    </button>
                  </div>
                )}
                <p className="text-[10px] text-gray-400 mt-1 pl-1">
                  {categoryMode === "select" ? "Select from existing or create a new one" : "Enter the new category name then save"}
                </p>
              </div>
              <div>
                <label className="block text-sm font-medium mb-2">Product Image</label>
                <div className="flex space-x-2 mb-3">
                  <button type="button" onClick={() => { setImageUploadMethod("upload"); setProductForm({ ...productForm, image: "" }); }}
                    className={`flex-1 px-4 py-2 rounded-lg font-medium transition ${imageUploadMethod === "upload" ? "bg-blue-600 text-white" : "bg-gray-200 text-gray-700 hover:bg-gray-300"}`}>
                    📤 Upload Image
                  </button>
                  <button type="button" onClick={() => { setImageUploadMethod("url"); setSelectedFile(null); setImagePreview(""); }}
                    className={`flex-1 px-4 py-2 rounded-lg font-medium transition ${imageUploadMethod === "url" ? "bg-blue-600 text-white" : "bg-gray-200 text-gray-700 hover:bg-gray-300"}`}>
                    🔗 Image URL
                  </button>
                </div>
                {imageUploadMethod === "upload" && (
                  <div className="grid grid-cols-2 gap-4">
                    <div className="border-2 border-dashed border-gray-300 rounded-lg p-4 text-center hover:border-blue-500 transition">
                      <input type="file" accept="image/*" onChange={handleFileSelect} className="hidden" id="image-upload" />
                      <label htmlFor="image-upload" className="cursor-pointer">
                        {imagePreview ? (
                          <div>
                            <Image src={imagePreview.trim()} alt="Preview" width={100} height={100} className="max-h-24 mx-auto mb-2 rounded-lg" style={{ width: 'auto', height: 'auto' }} unoptimized />
                            <p className="text-[10px] text-blue-600 font-bold uppercase">Main Image</p>
                          </div>
                        ) : (
                          <div>
                            <div className="text-2xl mb-1">📷</div>
                            <p className="text-[10px] text-gray-500 font-bold uppercase">Upload Retail</p>
                          </div>
                        )}
                      </label>
                    </div>

                    <div className="border-2 border-dashed border-blue-300 bg-blue-50/5 rounded-lg p-4 text-center hover:border-blue-500 transition">
                      <input type="file" accept="image/*" onChange={handleWholesaleFileSelect} className="hidden" id="wholesale-image-upload" />
                      <label htmlFor="wholesale-image-upload" className="cursor-pointer">
                        {wholesaleImagePreview ? (
                          <div>
                            <Image src={wholesaleImagePreview.trim()} alt="Wholesale Preview" width={100} height={100} className="max-h-24 mx-auto mb-2 rounded-lg" style={{ width: 'auto', height: 'auto' }} unoptimized />
                            <p className="text-[10px] text-blue-600 font-bold uppercase">Wholesale Image</p>
                          </div>
                        ) : (
                          <div>
                            <div className="flex justify-center mb-1 text-blue-500"><Package size={24} /></div>
                            <p className="text-[10px] text-blue-400 font-bold uppercase">Upload Carton</p>
                          </div>
                        )}
                      </label>
                    </div>
                  </div>
                )}
                {imageUploadMethod === "url" && (
                  <div className="space-y-3">
                    <input type="text" value={productForm.image} onChange={(e) => { setProductForm({ ...productForm, image: e.target.value }); setImagePreview(e.target.value); }} className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500" placeholder="Retail Image URL" />
                    <input type="text" value={productForm.wholesaleImageUrl} onChange={(e) => { setProductForm({ ...productForm, wholesaleImageUrl: e.target.value }); setWholesaleImagePreview(e.target.value); }} className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500" placeholder="Carton Image URL (Optional)" />
                    
                    <div className="flex gap-4">
                        {imagePreview && imagePreview.trim() && (
                            <div className="flex-1 border rounded-lg p-2">
                                <p className="text-[8px] text-gray-400 uppercase mb-1">Retail Preview</p>
                                <Image src={imagePreview.trim()} alt="Main Preview" width={100} height={100} className="max-h-20 mx-auto rounded" unoptimized onError={() => setImagePreview("")} />
                            </div>
                        )}
                        {wholesaleImagePreview && wholesaleImagePreview.trim() && (
                            <div className="flex-1 border rounded-lg p-2 border-blue-200">
                                <p className="text-[8px] text-gray-400 uppercase mb-1">Carton Preview</p>
                                <Image src={wholesaleImagePreview.trim()} alt="Wholesale Preview" width={100} height={100} className="max-h-20 mx-auto rounded" unoptimized onError={() => setWholesaleImagePreview("")} />
                            </div>
                        )}
                    </div>
                  </div>
                )}
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Description</label>
                <textarea value={productForm.description} onChange={(e) => setProductForm({ ...productForm, description: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500" rows={3} placeholder="Product description..." />
              </div>
              <div className="flex space-x-3 pt-4">
                <button type="button" onClick={() => { setShowProductModal(false); setEditingProduct(null); setSelectedFile(null); setImagePreview(""); }} className="flex-1 bg-gray-300 text-gray-700 px-4 py-3 rounded-lg font-semibold hover:bg-gray-400 transition" disabled={uploadingImage}>
                  Cancel
                </button>
                <button type="button" onClick={handleSaveProduct} disabled={uploadingImage} className="flex-1 bg-blue-600 text-white px-4 py-3 rounded-lg font-semibold hover:bg-blue-700 transition flex items-center justify-center space-x-2 disabled:bg-gray-400">
                  {uploadingImage ? (
                    <><div className="animate-spin rounded-full h-5 w-5 border-b-2 border-white"></div><span>Uploading... {uploadProgress > 0 ? `${uploadProgress.toFixed(0)}%` : ''}</span></>
                  ) : (
                    <><Save size={20} /><span>{editingProduct ? "Update Product" : "Add Product"}</span></>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* AI Agents */}
      <div className="fixed bottom-6 right-6 z-[100]">
        {activeTab === "credits" ? (
          <CreditAIAgent onDebtParsed={handleAICreditParsed} />
        ) : (
          <ProductAIAgent onProductParsed={handleAIProductParsed} products={products} />
        )}
      </div>
    </div>
  );
}