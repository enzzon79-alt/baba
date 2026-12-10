import React, { useState, useEffect, useMemo } from 'react';
import {
  ShieldCheck,
  ArrowDownLeft,
  ArrowUpRight,
  Users,
  ShoppingBag,
  Settings,
  CheckCircle2,
  XCircle,
  Eye,
  Copy,
  Check,
  Search,
  Wallet,
  Plus,
  Edit3,
  Trash2,
  Ban,
  RefreshCw,
  Clock,
  FileText,
  Send,
  X,
  AlertCircle,
  MessageSquare,
  Tag,
  Building2
} from 'lucide-react';
import {
  User,
  Product,
  OrderStatus,
  AssistantConversation,
  ResaleListing,
  Negotiation
} from '../types';
import {
  getUsers,
  syncAdminCollectionsFromFirestore,
  subscribeAdminFirestoreRealtime,
  signInAdminFirebaseAuth,
  isAdminUserRecord,
  toIsoTimestamp,
  approveKYCAsync,
  rejectKYCAsync,
  suspendUser,
  reactivateUser,
  deleteUserAccount,
  getWallet,
  adjustUserBalance,
  getDeposits,
  approveDepositAsync,
  rejectDepositAsync,
  getWithdrawals,
  processWithdrawalAsync,
  getOrders,
  approveOrderAsync,
  rejectOrderAsync,
  updateOrderStatus,
  getOrderStatusLabel,
  getAllResaleListings,
  approveResaleListingAsync,
  rejectResaleListingAsync,
  getNegotiations,
  approveNegotiationProposalAsync,
  rejectNegotiationProposalAsync,
  createNegotiation,
  respondBuyerNegotiation,
  sendNegotiationMessage,
  purchaseResaleListing,
  getProducts,
  updateProduct,
  createProduct,
  seedStarterCatalogToFirestore,
  getAllAssistantConversations,
  adminReplyAssistantConversation,
  adminUpdateAssistantStatus,
  markAssistantConversationRead,
  formatKz,
  hasVerifiedIdentity,
  DB_STATE_EVENT
} from '../services/db';
import { CATEGORIES } from '../data/mockData';
import { auth } from '../services/firebase';
import { copyTextToClipboard } from '../utils/image';

interface AdminPanelProps {
  currentUser: User;
  onDataChanged?: () => void;
}

type AdminTab = 'validacao_bi' | 'depositos' | 'saques' | 'users' | 'operacoes' | 'ajustes';

const dateFormatterAO = (() => {
  try {
    return new Intl.DateTimeFormat('pt-AO', { dateStyle: 'short', timeStyle: 'short' });
  } catch {
    return null;
  }
})();

function formatDateAO(raw?: unknown): string {
  const iso = toIsoTimestamp(raw);
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  if (dateFormatterAO) {
    try {
      return dateFormatterAO.format(d);
    } catch {}
  }
  return d.toLocaleDateString();
}

export const AdminPanel: React.FC<AdminPanelProps> = ({ currentUser, onDataChanged }) => {
  if (!isAdminUserRecord(currentUser)) {
    return (
      <div className="w-full max-w-xl mx-auto p-6 sm:p-8 rounded-3xl bg-[#0A1026] border-2 border-red-500/60 text-white text-center space-y-3 my-8 shadow-xl">
        <AlertCircle className="w-10 h-10 text-red-400 mx-auto" />
        <h2 className="text-lg font-black">Acesso Restrito ao Administrador</h2>
        <p className="text-xs text-slate-300 leading-relaxed">
          Apenas administradores autorizados podem visualizar pedidos pendentes, validar Bilhetes de Identidade ou aprovar e rejeitar operações.
        </p>
      </div>
    );
  }

  return <AdminPanelInner currentUser={currentUser} onDataChanged={onDataChanged} />;
};

const AdminPanelInner: React.FC<AdminPanelProps> = ({ currentUser, onDataChanged }) => {
  const [activeTab, setActiveTab] = useState<AdminTab>('validacao_bi');
  const [tick, setTick] = useState(0);
  const [isSyncing, setIsSyncing] = useState(false);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [rejectBusy, setRejectBusy] = useState(false);
  const [realtimeKey, setRealtimeKey] = useState(0);
  const [firestoreStatus, setFirestoreStatus] = useState<'connecting' | 'live' | 'error'>('connecting');
  const [firestoreError, setFirestoreError] = useState<{
    collection?: string;
    message: string;
    code?: string;
  } | null>(null);
  const [fbAuthEmail, setFbAuthEmail] = useState(currentUser?.email || '');
  const [fbAuthPassword, setFbAuthPassword] = useState('');
  const [fbAuthBusy, setFbAuthBusy] = useState(false);
  const [fbAuthError, setFbAuthError] = useState('');
  const [feedback, setFeedback] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);
  const feedbackTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  // Filters & search
  const [depositFilter, setDepositFilter] = useState<'pendente' | 'aprovado' | 'rejeitado' | 'todos'>('pendente');
  const [withdrawalFilter, setWithdrawalFilter] = useState<'pendente' | 'processado' | 'rejeitado' | 'todos'>('pendente');
  const [userFilter, setUserFilter] = useState<'todos' | 'em_processamento' | 'ativo' | 'suspenso' | 'rejeitado'>('todos');
  const [userSearch, setUserSearch] = useState('');
  const [opsSubTab, setOpsSubTab] = useState<'pedidos' | 'revendas' | 'negociacoes'>('revendas');
  const [listingFilter, setListingFilter] = useState<'todos' | 'ativo' | 'pendente' | 'vendido'>('todos');
  const [listingSearch, setListingSearch] = useState('');
  const [negFilter, setNegFilter] = useState<'todas' | 'minhas' | 'aguardando_adm' | 'em_curso'>('todas');
  const [settingsSubTab, setSettingsSubTab] = useState<'catalogo' | 'suporte'>('suporte');
  const [catalogSearch, setCatalogSearch] = useState('');
  const [catalogLimit, setCatalogLimit] = useState(30);
  const [seedingCatalog, setSeedingCatalog] = useState(false);

  // Resale negotiation & purchase modals
  const [proposeListing, setProposeListing] = useState<ResaleListing | null>(null);
  const [proposeBuyerName, setProposeBuyerName] = useState('');
  const [proposePrice, setProposePrice] = useState('');
  const [proposeMessage, setProposeMessage] = useState('');
  const [buyListingConfirm, setBuyListingConfirm] = useState<{
    listing: ResaleListing;
    price: number;
    negotiationId?: string;
  } | null>(null);
  const [activeNegId, setActiveNegId] = useState<string | null>(null);
  const [negChatInput, setNegChatInput] = useState('');
  const [negCounterOpen, setNegCounterOpen] = useState(false);
  const [negCounterValue, setNegCounterValue] = useState('');

  // Modals & action dialogs
  const [biModalUser, setBiModalUser] = useState<User | null>(null);
  const [receiptPreview, setReceiptPreview] = useState<{ title: string; src: string } | null>(null);
  const [rejectModal, setRejectModal] = useState<{
    title: string;
    placeholder: string;
    onConfirm: (reason: string) => Promise<void> | void;
  } | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  // Balance adjustment modal
  const [balanceModalUser, setBalanceModalUser] = useState<User | null>(null);
  const [balanceType, setBalanceType] = useState<'add' | 'remove'>('add');
  const [balanceAmount, setBalanceAmount] = useState('');
  const [balanceReason, setBalanceReason] = useState('');

  // Product editor modal
  const [editingProduct, setEditingProduct] = useState<Partial<Product> | null>(null);
  const [isNewProduct, setIsNewProduct] = useState(false);

  // Assistant support reply
  const [selectedConvId, setSelectedConvId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');

  // Copied IBAN feedback
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const refresh = () => {
    setTick(t => t + 1);
    onDataChanged?.();
  };

  const triggerManualSync = (showToast = true) => {
    setIsSyncing(true);
    syncAdminCollectionsFromFirestore()
      .then(result => {
        refresh();
        const errs = result?.firestoreErrors || [];
        if (errs.length > 0) {
          setFirestoreStatus('error');
          setFirestoreError(errs[0]);
          if (showToast) {
            notify(errs[0].message, 'error');
          }
        } else {
          setFirestoreStatus('live');
          setFirestoreError(null);
          if (showToast) {
            notify('Dados sincronizados com o Cloud Firestore em tempo real.');
          }
        }
      })
      .catch((err: any) => {
        refresh();
        if (showToast) {
          notify(err?.message || 'Não foi possível sincronizar agora.', 'error');
        }
      })
      .finally(() => setIsSyncing(false));
  };

  const handleFirebaseAdminSignIn = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setFbAuthError('');
    setFbAuthBusy(true);
    try {
      await signInAdminFirebaseAuth(fbAuthEmail, fbAuthPassword);
      setFbAuthPassword('');
      setFirestoreError(null);
      setFirestoreStatus('connecting');
      setRealtimeKey(k => k + 1);
      triggerManualSync(false);
      notify('Sessão Firebase Admin autenticada! A sincronizar Cloud Firestore em tempo real.');
    } catch (err: any) {
      setFbAuthError(err?.message || 'Falha ao autenticar conta Admin no Firebase Auth.');
    } finally {
      setFbAuthBusy(false);
    }
  };

  useEffect(() => {
    let active = true;
    setIsSyncing(true);
    setFirestoreStatus('connecting');

    const unsubFirestore = subscribeAdminFirestoreRealtime({
      onCollectionSync: () => {
        if (!active) return;
        setFirestoreStatus('live');
        setFirestoreError(null);
        setTick(t => t + 1);
      },
      onError: (colName, message, code) => {
        if (!active) return;
        setFirestoreStatus('error');
        setFirestoreError({ collection: colName, message, code });
      }
    });

    syncAdminCollectionsFromFirestore()
      .then(result => {
        if (!active) return;
        const errs = result?.firestoreErrors || [];
        if (errs.length > 0) {
          setFirestoreStatus('error');
          setFirestoreError(errs[0]);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) {
          setIsSyncing(false);
          setTick(t => t + 1);
        }
      });

    const onDb = () => setTick(t => t + 1);
    window.addEventListener(DB_STATE_EVENT, onDb);
    return () => {
      active = false;
      unsubFirestore();
      window.removeEventListener(DB_STATE_EVENT, onDb);
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    };
  }, [realtimeKey]);

  const notify = (msg: string, type: 'success' | 'error' = 'success') => {
    setFeedback({ msg, type });
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = setTimeout(() => setFeedback(null), 4000);
  };

  const users = useMemo(() => getUsers(), [tick]);
  const deposits = useMemo(() => getDeposits(), [tick]);
  const withdrawals = useMemo(() => getWithdrawals(), [tick]);
  const orders = useMemo(() => getOrders(), [tick]);
  const listings = useMemo(() => getAllResaleListings(), [tick]);
  const negotiations = useMemo(() => getNegotiations(currentUser.id), [tick, currentUser.id]);
  const products = useMemo(() => getProducts(), [tick]);
  const conversations = useMemo(() => getAllAssistantConversations(), [tick]);

  const nonAdminUsers = useMemo(
    () => users.filter(u => u && !isAdminUserRecord(u)),
    [users]
  );

  const isPendingBIUser = (u: User) => {
    const st = String(u.accountStatus || '').toLowerCase();
    const bankSt = String(u.bankLinkStatus || '').toLowerCase();
    return (
      bankSt === 'em_analise' ||
      !st ||
      st === 'em_processamento' ||
      st === 'pendente' ||
      st === 'em_analise'
    );
  };

  const pendingUsers = useMemo(
    () => nonAdminUsers.filter(isPendingBIUser),
    [nonAdminUsers]
  );
  const activeUsers = useMemo(
    () => nonAdminUsers.filter(u => u.accountStatus === 'ativo'),
    [nonAdminUsers]
  );
  const verifiedUsers = useMemo(
    () => nonAdminUsers.filter(u => u.bankLinkStatus === 'aprovada' || hasVerifiedIdentity(u)),
    [nonAdminUsers]
  );

  const pendingDeposits = useMemo(() => deposits.filter(d => d.status === 'pendente'), [deposits]);
  const pendingWithdrawals = useMemo(() => withdrawals.filter(w => w.status === 'pendente'), [withdrawals]);
  const pendingOrders = useMemo(() => orders.filter(o => o.status === 'aguardando_aprovacao'), [orders]);
  const pendingListings = useMemo(() => listings.filter(l => l.status === 'pendente'), [listings]);
  const activeListings = useMemo(() => listings.filter(l => l.status === 'ativo'), [listings]);
  const soldListings = useMemo(() => listings.filter(l => l.status === 'vendido'), [listings]);
  const pendingNegs = useMemo(() => negotiations.filter(n => n.status === 'aguardando_adm'), [negotiations]);
  const myAdminNegs = useMemo(
    () => negotiations.filter(n => n.buyerId === currentUser.id),
    [negotiations, currentUser.id]
  );
  const openNegs = useMemo(
    () =>
      negotiations.filter(n =>
        ['pendente', 'contraproposta', 'aceite', 'aguardando_adm'].includes(n.status)
      ),
    [negotiations]
  );
  const adminWallet = useMemo(() => getWallet(currentUser.id), [tick, currentUser.id]);
  const escalatedConvs = useMemo(
    () => conversations.filter(c => c.status === 'aguardando_adm' || c.unreadByAdmin),
    [conversations]
  );

  const pendingOpsCount = pendingOrders.length + pendingListings.length + pendingNegs.length;

  const filteredListings = useMemo(() => {
    const q = listingSearch.trim().toLowerCase();
    const list = listings.filter(l => {
      if (listingFilter !== 'todos' && l.status !== listingFilter) return false;
      if (q) {
        return (
          l.productName.toLowerCase().includes(q) ||
          l.sellerName.toLowerCase().includes(q) ||
          (l.customDescription || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
    const priority: Record<string, number> = {
      pendente: 0,
      ativo: 1,
      pausado: 2,
      vendido: 3,
      rejeitado: 4
    };
    return [...list].sort((a, b) => {
      const pa = priority[a.status] ?? 5;
      const pb = priority[b.status] ?? 5;
      if (pa !== pb) return pa - pb;
      return (
        new Date(toIsoTimestamp(b.createdAt) || 0).getTime() -
        new Date(toIsoTimestamp(a.createdAt) || 0).getTime()
      );
    });
  }, [listings, listingFilter, listingSearch]);

  const filteredNegotiations = useMemo(() => {
    const list = negotiations.filter(n => {
      if (negFilter === 'minhas') return n.buyerId === currentUser.id;
      if (negFilter === 'aguardando_adm') return n.status === 'aguardando_adm';
      if (negFilter === 'em_curso') {
        return ['pendente', 'contraproposta', 'aceite', 'aguardando_adm'].includes(n.status);
      }
      return true;
    });
    return [...list].sort(
      (a, b) =>
        new Date(toIsoTimestamp(b.updatedAt || b.createdAt) || 0).getTime() -
        new Date(toIsoTimestamp(a.updatedAt || a.createdAt) || 0).getTime()
    );
  }, [negotiations, negFilter, currentUser.id]);

  const activeNeg: Negotiation | null = useMemo(
    () => negotiations.find(n => n.id === activeNegId) || null,
    [negotiations, activeNegId]
  );

  const filteredCatalogProducts = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      p =>
        p.name.toLowerCase().includes(q) ||
        (p.brand || '').toLowerCase().includes(q) ||
        (p.category || '').toLowerCase().includes(q)
    );
  }, [products, catalogSearch]);

  const openRejectPrompt = (
    title: string,
    placeholder: string,
    onConfirm: (reason: string) => Promise<void> | void
  ) => {
    setRejectReason('');
    setRejectBusy(false);
    setRejectModal({ title, placeholder, onConfirm });
  };

  const handleCopy = async (text: string, id: string) => {
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    }
  };

  const handleBalanceSubmit = (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!balanceModalUser) return;
    const num = Number(balanceAmount);
    if (!num || num <= 0) {
      notify('Insere um valor positivo válido em Kz.', 'error');
      return;
    }
    try {
      adjustUserBalance(
        balanceModalUser.id,
        num,
        balanceType,
        balanceReason.trim() || (balanceType === 'add' ? 'Crédito Administrativo' : 'Débito Administrativo'),
        currentUser.id
      );
      notify(
        `${balanceType === 'add' ? 'Adicionado' : 'Debitado'} ${formatKz(num)} na conta de ${balanceModalUser.name}.`
      );
      setBalanceModalUser(null);
      setBalanceAmount('');
      setBalanceReason('');
      refresh();
    } catch (err: any) {
      notify(err?.message || 'Erro ao ajustar saldo.', 'error');
    }
  };

  const handleSaveProduct = (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!editingProduct) return;
    try {
      if (isNewProduct) {
        if (!editingProduct.name?.trim() || !editingProduct.officialPrice) {
          notify('Preenche o nome e o preço oficial do produto.', 'error');
          return;
        }
        createProduct({
          name: editingProduct.name.trim(),
          description: editingProduct.description?.trim() || 'Artigo oficial verificado BABA SHOPPING.',
          category: editingProduct.category || 'computadores_eletronicos',
          brand: editingProduct.brand?.trim() || 'BABA Official',
          officialPrice: Number(editingProduct.officialPrice),
          suggestedResalePrice:
            Number(editingProduct.suggestedResalePrice) ||
            Math.round(Number(editingProduct.officialPrice) * 1.35),
          stock: Number(editingProduct.stock ?? 50),
          imageUrl:
            editingProduct.imageUrl?.trim() ||
            'https://images.unsplash.com/photo-1526738549149-8e07eca6c147?w=800&auto=format&fit=crop&q=80',
          status: (editingProduct.status as Product['status']) || 'disponivel',
          type: 'fisico',
          createdAt: new Date().toISOString(),
          resaleEligible: true,
          deliveryTime: 'Imediato na plataforma',
          deliveryConditions: 'Custódia Digital BABA SHOPPING',
          moq: '1 unidade',
          supplierName: 'Hub Oficial BABA Angola',
          supplierRating: 4.9,
          features: ['Garantia BABA Trade Assurance', 'Elegível para Revenda P2P']
        });
        notify('Novo produto criado no catálogo oficial!');
      } else if (editingProduct.id) {
        updateProduct(editingProduct.id, {
          name: editingProduct.name,
          category: editingProduct.category || 'computadores_eletronicos',
          brand: editingProduct.brand,
          officialPrice: Number(editingProduct.officialPrice),
          suggestedResalePrice: Number(editingProduct.suggestedResalePrice),
          stock: Number(editingProduct.stock),
          status: editingProduct.status,
          imageUrl: editingProduct.imageUrl,
          description: editingProduct.description
        });
        notify(`Produto "${editingProduct.name}" atualizado!`);
      }
      setEditingProduct(null);
      refresh();
    } catch (err: any) {
      notify(err?.message || 'Erro ao guardar produto.', 'error');
    }
  };

  const filteredDeposits = useMemo(() => {
    const list =
      depositFilter === 'todos' ? deposits : deposits.filter(d => d.status === depositFilter);
    return [...list].sort(
      (a, b) =>
        new Date(toIsoTimestamp(b.createdAt) || 0).getTime() -
        new Date(toIsoTimestamp(a.createdAt) || 0).getTime()
    );
  }, [deposits, depositFilter]);

  const filteredWithdrawals = useMemo(() => {
    const list =
      withdrawalFilter === 'todos'
        ? withdrawals
        : withdrawals.filter(w => w.status === withdrawalFilter);
    return [...list].sort(
      (a, b) =>
        new Date(toIsoTimestamp(b.createdAt) || 0).getTime() -
        new Date(toIsoTimestamp(a.createdAt) || 0).getTime()
    );
  }, [withdrawals, withdrawalFilter]);

  const filteredUsers = useMemo(() => {
    return nonAdminUsers.filter(u => {
      if (userFilter === 'em_processamento') {
        if (!isPendingBIUser(u)) return false;
      } else if (userFilter !== 'todos' && u.accountStatus !== userFilter) {
        return false;
      }
      if (userSearch.trim()) {
        const q = userSearch.toLowerCase();
        return (
          (u.name || '').toLowerCase().includes(q) ||
          (u.email || '').toLowerCase().includes(q) ||
          (u.phone || '').toLowerCase().includes(q) ||
          (u.idNumber || '').toLowerCase().includes(q) ||
          (u.iban || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [nonAdminUsers, userFilter, userSearch]);

  const selectedConv: AssistantConversation | undefined = useMemo(
    () => conversations.find(c => c.id === selectedConvId) || conversations[0],
    [conversations, selectedConvId]
  );

  return (
    <div className="w-full max-w-5xl mx-auto space-y-5 pb-16">
      {/* Feedback Toast (fixo no topo para visibilidade imediata no iPhone) */}
      {feedback && (
        <div
          className={`fixed top-3 left-3 right-3 sm:left-auto sm:top-5 sm:right-6 sm:max-w-md z-[120] p-3.5 rounded-2xl border text-xs font-bold flex items-center justify-between gap-2 shadow-xl ${
            feedback.type === 'error'
              ? 'bg-red-950 border-red-500 text-red-100'
              : 'bg-emerald-950 border-emerald-500 text-emerald-100'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {feedback.type === 'error' ? (
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            )}
            <span className="break-words">{feedback.msg}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-slate-300 hover:text-white cursor-pointer p-1 shrink-0"
          >
            ✕
          </button>
        </div>
      )}

      {/* ============================================================ */}
      {/* CARD PRINCIPAL DO DESIGN: MIDNIGHT NAVY & ROYAL BLUE DASHBOARD */}
      {/* ============================================================ */}
      <div className="bg-[#0A1026] border-2 border-[#0EA5E9]/70 rounded-3xl p-5 sm:p-7 shadow-xl space-y-5 text-white">
        {/* Header Row */}
        <div className="flex items-start gap-4">
          <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-[#2563EB] flex items-center justify-center shadow-lg shadow-blue-600/35 shrink-0 border border-blue-400/40">
            <ShieldCheck className="w-7 h-7 sm:w-8 sm:h-8 text-white stroke-[2.2]" />
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="text-[11px] sm:text-xs font-black tracking-[0.18em] text-[#38BDF8] uppercase">
                  Controlo Total
                </span>
                <span
                  className={`inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full border text-[10px] sm:text-[11px] font-black uppercase tracking-wider ${
                    firestoreStatus === 'live'
                      ? 'bg-emerald-950/90 border-emerald-500/45 text-emerald-400'
                      : firestoreStatus === 'error'
                      ? 'bg-red-950/90 border-red-500/45 text-red-300'
                      : 'bg-amber-950/90 border-amber-500/45 text-amber-300'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      firestoreStatus === 'live'
                        ? 'bg-emerald-400'
                        : firestoreStatus === 'error'
                        ? 'bg-red-400'
                        : 'bg-amber-400 animate-pulse'
                    }`}
                  />
                  <span>
                    {firestoreStatus === 'live'
                      ? 'Tempo Real Ativo (Firestore)'
                      : firestoreStatus === 'error'
                      ? 'Permissão Firestore Pendente'
                      : 'A Ligar Firestore...'}
                  </span>
                </span>
              </div>
              <button
                type="button"
                disabled={isSyncing}
                onClick={() => triggerManualSync(true)}
                className="px-3 py-1.5 rounded-xl bg-[#112456] hover:bg-[#193375] border border-[#38BDF8]/40 text-[11px] font-bold text-[#38BDF8] flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                <span>{isSyncing ? 'A sincronizar...' : 'Sincronizar'}</span>
              </button>
            </div>
            <h1 className="font-serif text-2xl sm:text-3xl font-black text-white tracking-tight leading-tight">
              Painel do Administrador
            </h1>
            <p className="text-xs font-mono text-slate-400 truncate">
              ID ADM: {currentUser.id}
            </p>
          </div>
        </div>

        {/* Cloud Firestore Auth / Permission Diagnostic Banner */}
        {firestoreError && (
          <div className="rounded-2xl bg-red-950/55 border border-red-500/50 p-4 space-y-3 text-xs">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <div className="space-y-1 min-w-0">
                <div className="font-black text-red-200 uppercase tracking-wide">
                  Ligação Cloud Firestore ({firestoreError.collection || 'coleção'})
                </div>
                <p className="text-red-100/90 leading-relaxed break-words">
                  {firestoreError.message}
                </p>
              </div>
            </div>

            {(!auth.currentUser || firestoreError.code === 'permission-denied') && (
              <form
                onSubmit={handleFirebaseAdminSignIn}
                className="pt-2 border-t border-red-500/30 space-y-2"
              >
                <div className="text-[11px] font-bold text-slate-200">
                  Inicia sessão com uma conta Administrador no Firebase Authentication para sincronizar e aprovar no Firestore:
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="email"
                    required
                    value={fbAuthEmail}
                    onChange={e => setFbAuthEmail(e.target.value)}
                    placeholder="Email Firebase do Admin"
                    className="px-3 py-2 rounded-xl bg-[#0A1026] border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#38BDF8]"
                  />
                  <input
                    type="password"
                    required
                    value={fbAuthPassword}
                    onChange={e => setFbAuthPassword(e.target.value)}
                    placeholder="Palavra-passe Firebase"
                    className="px-3 py-2 rounded-xl bg-[#0A1026] border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#38BDF8]"
                  />
                  <button
                    type="submit"
                    disabled={fbAuthBusy}
                    className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-blue-500 disabled:opacity-60 text-xs font-black text-white cursor-pointer"
                  >
                    {fbAuthBusy ? 'A autenticar...' : 'Autenticar Firebase'}
                  </button>
                </div>
                {fbAuthError && (
                  <p className="text-[11px] font-bold text-red-300">{fbAuthError}</p>
                )}
              </form>
            )}
          </div>
        )}

        {/* Highlighted Pill Box: TOTAL DE USUÁRIOS */}
        <div className="inline-block min-w-[200px] sm:min-w-[240px] rounded-2xl bg-[#112456] border border-[#2563EB]/65 px-5 py-3.5 shadow-inner">
          <div className="text-[10px] sm:text-[11px] font-black uppercase tracking-[0.12em] text-[#38BDF8]">
            Total de Usuários
          </div>
          <div className="text-3xl sm:text-4xl font-black text-white tabular-nums mt-0.5 leading-none">
            {nonAdminUsers.length}
          </div>
        </div>

        {/* 2x2 + Full-Width KPI Grid */}
        <div className="grid grid-cols-2 gap-3.5 sm:gap-4">
          {/* Card 1: USUÁRIOS REGISTADOS */}
          <button
            type="button"
            onClick={() => setActiveTab('users')}
            className="text-left rounded-2xl bg-[#101830] hover:bg-[#141E3B] border border-slate-700/60 hover:border-[#38BDF8]/60 p-4 sm:p-5 transition-all cursor-pointer group"
          >
            <div className="text-[10px] sm:text-[11px] font-black uppercase tracking-wider text-[#38BDF8]">
              Usuários Registados
            </div>
            <div className="text-2xl sm:text-3xl font-black text-white tabular-nums mt-2 leading-none">
              {nonAdminUsers.length}
            </div>
            <div className="text-[11px] sm:text-xs text-slate-400 mt-2.5 flex items-center justify-between gap-2">
              <span>No Banco de Dados</span>
              {pendingUsers.length > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 text-[10px] font-bold">
                  {pendingUsers.length} BI pend.
                </span>
              )}
            </div>
          </button>

          {/* Card 2: APROVAÇÃO / VALIDAÇÃO DE BILHETE (Electric Royal Blue Gradient) */}
          <button
            type="button"
            onClick={() => setActiveTab('validacao_bi')}
            className="text-left rounded-2xl bg-gradient-to-br from-[#1D63FF] to-[#2563EB] hover:from-[#2563EB] hover:to-[#1D4ED8] border border-blue-400/75 p-4 sm:p-5 shadow-lg shadow-blue-600/30 transition-all cursor-pointer"
          >
            <div className="text-[10px] sm:text-[11px] font-black uppercase tracking-wider text-cyan-200 flex items-center gap-1.5">
              <FileText className="w-3.5 h-3.5 shrink-0" />
              <span>Aprovação de Bilhete</span>
            </div>
            <div className="text-2xl sm:text-3xl font-black text-white tabular-nums mt-2 leading-none">
              {pendingUsers.length}
            </div>
            <div className="text-[11px] sm:text-xs text-blue-100 mt-2.5">
              {pendingUsers.length === 1 ? 'Conta em Análise' : 'Contas em Análise'}
            </div>
          </button>

          {/* Card 3: DEPÓSITOS PEND. */}
          <button
            type="button"
            onClick={() => setActiveTab('depositos')}
            className="text-left rounded-2xl bg-[#101830] hover:bg-[#141E3B] border border-slate-700/60 hover:border-[#38BDF8]/60 p-4 sm:p-5 transition-all cursor-pointer"
          >
            <div className="text-[10px] sm:text-[11px] font-black uppercase tracking-wider text-[#38BDF8]">
              Depósitos Pend.
            </div>
            <div className="text-2xl sm:text-3xl font-black text-white tabular-nums mt-2 leading-none">
              {pendingDeposits.length}
            </div>
            <div className="text-[11px] sm:text-xs text-slate-400 mt-2.5">
              Total: {deposits.length}
            </div>
          </button>

          {/* Card 4: SAQUES PEND. */}
          <button
            type="button"
            onClick={() => setActiveTab('saques')}
            className="text-left rounded-2xl bg-[#101830] hover:bg-[#141E3B] border border-slate-700/60 hover:border-amber-400/60 p-4 sm:p-5 transition-all cursor-pointer"
          >
            <div className="text-[10px] sm:text-[11px] font-black uppercase tracking-wider text-amber-400">
              Saques Pend.
            </div>
            <div className="text-2xl sm:text-3xl font-black text-white tabular-nums mt-2 leading-none">
              {pendingWithdrawals.length}
            </div>
            <div className="text-[11px] sm:text-xs text-slate-400 mt-2.5">
              Total: {withdrawals.length}
            </div>
          </button>

          {/* Card 5: OPERAÇÕES, REVENDAS P2P & NEGOCIAÇÕES (Full width) */}
          <div className="col-span-2 rounded-2xl bg-[#101830] border border-slate-700/60 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div
              onClick={() => {
                setActiveTab('operacoes');
                setOpsSubTab('revendas');
              }}
              className="cursor-pointer flex-1"
            >
              <div className="text-[10px] sm:text-[11px] font-black uppercase tracking-wider text-purple-400">
                Compras, Revendas P2P &amp; Negociações
              </div>
              <div className="text-2xl sm:text-3xl font-black text-white tabular-nums mt-1.5 leading-none">
                {activeListings.length}{' '}
                <span className="text-xs sm:text-sm font-bold text-amber-300">
                  {activeListings.length === 1 ? 'produto à venda' : 'produtos à venda'}
                </span>
              </div>
              <div className="text-[11px] sm:text-xs text-slate-400 mt-2">
                Pedidos: {orders.length} · Revendas P2P: {listings.length} · Negociações: {negotiations.length}
                {pendingOpsCount > 0 ? ` · ${pendingOpsCount} pendentes` : ''}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('operacoes');
                  setOpsSubTab('revendas');
                }}
                className="text-[11px] font-black text-amber-950 bg-amber-400 hover:bg-amber-300 px-3.5 py-2 rounded-xl transition-colors cursor-pointer"
              >
                Ver &amp; Negociar Revendas ({activeListings.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('operacoes');
                  setOpsSubTab('negociacoes');
                }}
                className="text-[11px] font-bold text-purple-200 bg-purple-950/70 hover:bg-purple-900/80 border border-purple-500/40 px-3 py-2 rounded-xl transition-colors cursor-pointer"
              >
                Negociações ({negotiations.length})
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* ============================================================ */}
      {/* BARRA DE NAVEGAÇÃO INFERIOR ESTILO DOCK ESCURO */}
      {/* ============================================================ */}
      <div className="bg-[#141D35] border border-slate-700/75 rounded-2xl p-2 grid grid-cols-3 sm:grid-cols-6 gap-1.5 shadow-xl">
        <button
          type="button"
          onClick={() => setActiveTab('validacao_bi')}
          className={`py-2.5 px-2 rounded-xl flex flex-col items-center justify-center gap-1 text-[10px] sm:text-[11px] font-black uppercase tracking-wide transition-all cursor-pointer ${
            activeTab === 'validacao_bi'
              ? 'bg-[#2563EB] text-white shadow-lg shadow-blue-600/35'
              : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
          }`}
        >
          <FileText className="w-4 h-4" />
          <span>Aprovar BI ({pendingUsers.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('depositos')}
          className={`py-2.5 px-2 rounded-xl flex flex-col items-center justify-center gap-1 text-[10px] sm:text-[11px] font-black uppercase tracking-wide transition-all cursor-pointer ${
            activeTab === 'depositos'
              ? 'bg-[#2563EB] text-white shadow-lg shadow-blue-600/35'
              : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
          }`}
        >
          <ArrowDownLeft className="w-4 h-4" />
          <span>Depós. ({pendingDeposits.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('saques')}
          className={`py-2.5 px-2 rounded-xl flex flex-col items-center justify-center gap-1 text-[10px] sm:text-[11px] font-black uppercase tracking-wide transition-all cursor-pointer ${
            activeTab === 'saques'
              ? 'bg-[#2563EB] text-white shadow-lg shadow-blue-600/35'
              : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
          }`}
        >
          <ArrowUpRight className="w-4 h-4" />
          <span>Saques ({pendingWithdrawals.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('users')}
          className={`py-2.5 px-2 rounded-xl flex flex-col items-center justify-center gap-1 text-[10px] sm:text-[11px] font-black uppercase tracking-wide transition-all cursor-pointer ${
            activeTab === 'users'
              ? 'bg-[#2563EB] text-white shadow-lg shadow-blue-600/35'
              : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
          }`}
        >
          <Users className="w-4 h-4" />
          <span>Users ({nonAdminUsers.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('operacoes')}
          className={`py-2.5 px-2 rounded-xl flex flex-col items-center justify-center gap-1 text-[10px] sm:text-[11px] font-black uppercase tracking-wide transition-all cursor-pointer ${
            activeTab === 'operacoes'
              ? 'bg-[#2563EB] text-white shadow-lg shadow-blue-600/35'
              : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
          }`}
        >
          <ShoppingBag className="w-4 h-4" />
          <span>Operações ({pendingOpsCount})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('ajustes')}
          className={`py-2.5 px-2 rounded-xl flex flex-col items-center justify-center gap-1 text-[10px] sm:text-[11px] font-black uppercase tracking-wide transition-all cursor-pointer relative ${
            activeTab === 'ajustes'
              ? 'bg-[#2563EB] text-white shadow-lg shadow-blue-600/35'
              : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
          }`}
        >
          <Settings className="w-4 h-4" />
          <span>Ajustes{escalatedConvs.length > 0 ? ` (${escalatedConvs.length})` : ''}</span>
        </button>
      </div>

      {/* ============================================================ */}
      {/* CONTEÚDO DA ABA SELECIONADA (COM TODAS AS FUNCIONALIDADES) */}
      {/* ============================================================ */}
      <div className="bg-[#0A1026] border border-slate-800 rounded-3xl p-4 sm:p-6 text-white shadow-xl space-y-5">
        {/* ---------------- TAB 1: APROVAÇÃO & VALIDAÇÃO DE BILHETE (BI) ---------------- */}
        {activeTab === 'validacao_bi' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-4">
              <div>
                <h2 className="text-lg font-black text-white flex items-center gap-2">
                  <FileText className="w-5 h-5 text-[#38BDF8]" />
                  <span>Validação de Conta Bancária &amp; Bilhete (BI)</span>
                </h2>
                <p className="text-xs text-slate-400">
                  O Bilhete de Identidade é submetido quando o cliente vincula a sua conta bancária para recebimento. Confere os dados bancários e as fotos do BI.
                </p>
              </div>
              <button
                type="button"
                disabled={isSyncing}
                onClick={() => triggerManualSync(true)}
                className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-60 text-xs font-bold text-slate-200 flex items-center gap-1.5 cursor-pointer self-start shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-[#38BDF8] ${isSyncing ? 'animate-spin' : ''}`} />
                <span>{isSyncing ? 'A atualizar...' : 'Atualizar Contas'}</span>
              </button>
            </div>

            {/* Regra Obrigatória */}
            <div className="p-4 rounded-2xl bg-[#112456]/80 border border-blue-500/40 flex items-start gap-3">
              <ShieldCheck className="w-5 h-5 text-[#38BDF8] shrink-0 mt-0.5" />
              <div className="space-y-1 text-xs">
                <div className="font-black text-white uppercase tracking-wide">
                  Controlo de Vínculo Bancário &amp; Bilhete de Identidade (Angola)
                </div>
                <p className="text-slate-300 leading-relaxed">
                  Novos clientes acedem imediatamente à plataforma, mas só podem solicitar levantamentos após vincular conta bancária + BI e receber aprovação abaixo. Confere o <strong>IBAN</strong>, <strong>Frente</strong> e <strong>Verso</strong> do BI antes de aprovar.
                </p>
              </div>
            </div>

            {/* Lista de Contas Em Análise */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-black uppercase tracking-wider text-amber-400 flex items-center gap-2">
                  <Clock className="w-4 h-4" />
                  <span>Vínculos &amp; Documentos em Análise ({pendingUsers.length})</span>
                </h3>
              </div>

              {pendingUsers.length === 0 ? (
                <div className="p-10 rounded-2xl bg-[#101830] border border-slate-800 text-center space-y-2">
                  <CheckCircle2 className="w-10 h-10 text-emerald-400 mx-auto" />
                  <h4 className="text-sm font-black text-white">
                    Nenhuma validação pendente neste momento!
                  </h4>
                  <p className="text-xs text-slate-400">
                    Todos os vínculos bancários e Bilhetes de Identidade submetidos já foram analisados.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {pendingUsers.map(u => (
                    <div
                      key={u.id}
                      className="p-4 sm:p-5 rounded-2xl bg-[#101830] border border-blue-500/45 space-y-4 shadow-lg"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-3.5">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-11 h-11 rounded-2xl bg-[#2563EB] text-white font-black text-lg flex items-center justify-center shrink-0">
                            {u.name ? u.name.charAt(0).toUpperCase() : 'U'}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-base font-black text-white truncate">
                                {u.name}
                              </span>
                              <span className="px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-300 text-[10px] font-black uppercase">
                                {u.bankLinkStatus === 'em_analise' ? 'Banco & BI em Análise' : 'Em Análise'}
                              </span>
                            </div>
                            <div className="text-xs text-slate-400 mt-0.5 truncate">
                              {u.phone} · {u.email} · {u.city}, {u.province}
                            </div>
                          </div>
                        </div>

                        <div className="text-left sm:text-right shrink-0">
                          <span className="text-[10px] font-bold uppercase text-slate-400 block">
                            Nº do Bilhete (BI)
                          </span>
                          <span className="text-sm font-mono font-black text-[#38BDF8] tracking-wider">
                            {u.idNumber || 'Sem nº'}
                          </span>
                        </div>
                      </div>

                      {(u.bankName || u.iban || u.accountHolder) && (
                        <div className="p-3 rounded-xl bg-slate-950/75 border border-blue-500/30 grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                          <div>
                            <span className="text-[10px] uppercase font-bold text-slate-400 block">Banco</span>
                            <span className="font-bold text-white">{u.bankName || '—'}</span>
                          </div>
                          <div>
                            <span className="text-[10px] uppercase font-bold text-slate-400 block">IBAN de Recebimento</span>
                            <span className="font-mono font-bold text-[#38BDF8] break-all">{u.iban || '—'}</span>
                          </div>
                          <div>
                            <span className="text-[10px] uppercase font-bold text-slate-400 block">Titular</span>
                            <span className="font-bold text-white">{u.accountHolder || u.name}</span>
                          </div>
                        </div>
                      )}

                      {/* Pré-visualização Frente e Verso do BI */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-2.5 space-y-2">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-bold text-slate-300">1. Frente do BI</span>
                            <button
                              type="button"
                              onClick={() => setBiModalUser(u)}
                              className="text-[#38BDF8] hover:underline font-bold flex items-center gap-1 cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Ampliar</span>
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={() => setBiModalUser(u)}
                            className="w-full aspect-[16/10] rounded-lg bg-slate-900 border border-slate-800 overflow-hidden flex items-center justify-center cursor-pointer hover:border-[#38BDF8]/60 transition-colors"
                          >
                            {u.idCardFront ? (
                              <img
                                src={u.idCardFront}
                                alt={`Frente do BI de ${u.name}`}
                                decoding="async"
                                className="w-full h-full object-contain"
                              />
                            ) : (
                              <span className="text-xs text-slate-500">Sem foto frontal</span>
                            )}
                          </button>
                        </div>

                        <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-2.5 space-y-2">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-bold text-slate-300">2. Verso do BI</span>
                            <button
                              type="button"
                              onClick={() => setBiModalUser(u)}
                              className="text-[#38BDF8] hover:underline font-bold flex items-center gap-1 cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Ampliar</span>
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={() => setBiModalUser(u)}
                            className="w-full aspect-[16/10] rounded-lg bg-slate-900 border border-slate-800 overflow-hidden flex items-center justify-center cursor-pointer hover:border-[#38BDF8]/60 transition-colors"
                          >
                            {u.idCardBack ? (
                              <img
                                src={u.idCardBack}
                                alt={`Verso do BI de ${u.name}`}
                                decoding="async"
                                className="w-full h-full object-contain"
                              />
                            ) : (
                              <span className="text-xs text-slate-500">Sem foto traseira</span>
                            )}
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-800">
                        <span className="text-[11px] text-slate-500">
                          Registado em: {formatDateAO(u.createdAt)}
                        </span>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={busyActionId === u.id}
                            onClick={() =>
                              openRejectPrompt(
                                `Recusar BI de ${u.name}`,
                                'Motivo da recusa do Bilhete de Identidade...',
                                async reason => {
                                  setBusyActionId(u.id);
                                  try {
                                    await rejectKYCAsync(u.id, reason);
                                    notify(`Bilhete de ${u.name} recusado.`, 'error');
                                    refresh();
                                  } catch (err: any) {
                                    notify(err?.message || 'Erro ao recusar BI.', 'error');
                                  } finally {
                                    setBusyActionId(null);
                                  }
                                }
                              )
                            }
                            className="px-4 py-2 rounded-xl bg-red-600/85 hover:bg-red-600 disabled:opacity-50 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
                          >
                            <XCircle className="w-4 h-4" />
                            <span>Recusar Bilhete</span>
                          </button>
                          <button
                            type="button"
                            disabled={busyActionId === u.id}
                            onClick={async () => {
                              setBusyActionId(u.id);
                              try {
                                await approveKYCAsync(u.id);
                                notify(`Conta de ${u.name} validada e ativada com sucesso!`);
                                refresh();
                              } catch (err: any) {
                                notify(err?.message || 'Erro ao validar conta.', 'error');
                              } finally {
                                setBusyActionId(null);
                              }
                            }}
                            className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-black text-white flex items-center gap-1.5 shadow-md shadow-emerald-600/20 cursor-pointer"
                          >
                            <CheckCircle2 className="w-4 h-4" />
                            <span>
                              {busyActionId === u.id
                                ? 'A validar...'
                                : u.bankLinkStatus === 'em_analise'
                                ? 'Aprovar Banco & BI'
                                : 'Aprovar & Validar Conta'}
                            </span>
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Contas Bancárias & BIs Já Validados */}
            <div className="space-y-3 pt-2">
              <h3 className="text-xs font-black uppercase tracking-wider text-emerald-400">
                Contas Bancárias &amp; BIs Validados ({verifiedUsers.length})
              </h3>
              {verifiedUsers.length === 0 ? (
                <div className="p-6 rounded-2xl bg-[#101830] border border-slate-800 text-center text-xs text-slate-400">
                  Nenhum vínculo bancário com BI validado ainda.
                </div>
              ) : (
                <div className="divide-y divide-slate-800 rounded-2xl border border-slate-800 bg-[#101830] overflow-hidden">
                  {verifiedUsers.slice(0, 15).map(u => (
                    <div
                      key={u.id}
                      className="p-3.5 flex items-center justify-between gap-3 text-xs hover:bg-slate-900/60"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-white truncate">{u.name}</span>
                          <span className="text-[10px] font-black px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                            {u.bankLinkStatus === 'aprovada' ? 'BANCO & BI VALIDADO' : 'BI VALIDADO'}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono mt-0.5 truncate">
                          BI: {u.idNumber || '—'}{u.iban ? ` · IBAN: ${u.iban}` : ''} · {u.phone}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setBiModalUser(u)}
                        className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-[11px] font-bold text-[#38BDF8] flex items-center gap-1 shrink-0 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Ver Banco &amp; BI</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ---------------- TAB 2: DEPÓSITOS ---------------- */}
        {activeTab === 'depositos' && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-4">
              <div>
                <h2 className="text-lg font-black text-white flex items-center gap-2">
                  <ArrowDownLeft className="w-5 h-5 text-[#38BDF8]" />
                  <span>Gestão de Depósitos ({deposits.length})</span>
                </h2>
                <p className="text-xs text-slate-400">
                  Confere os comprovativos submetidos pelos clientes antes de creditar o saldo em Kwanzas.
                </p>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {(['pendente', 'aprovado', 'rejeitado', 'todos'] as const).map(f => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setDepositFilter(f)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold capitalize cursor-pointer ${
                      depositFilter === f
                        ? 'bg-[#2563EB] text-white'
                        : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>

            {filteredDeposits.length === 0 ? (
              <div className="p-8 rounded-2xl bg-[#101830] border border-slate-800 text-center text-xs text-slate-400 space-y-3">
                <div>Nenhum pedido de depósito neste filtro.</div>
                {depositFilter !== 'todos' && deposits.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setDepositFilter('todos')}
                    className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-[#38BDF8] font-bold cursor-pointer"
                  >
                    Ver Todos ({deposits.length})
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                {filteredDeposits.map(d => (
                  <div
                    key={d.id}
                    className="p-4 rounded-2xl bg-[#101830] border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-black text-white">{d.userName}</span>
                        <span
                          className={`text-[10px] font-black px-2 py-0.5 rounded uppercase ${
                            d.status === 'aprovado'
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : d.status === 'pendente'
                              ? 'bg-amber-500/20 text-amber-300'
                              : 'bg-red-500/20 text-red-300'
                          }`}
                        >
                          {d.status}
                        </span>
                      </div>
                      <div className="text-xs text-slate-400">
                        Método: <strong className="text-slate-200">{d.paymentMethod}</strong> · Ref:{' '}
                        <span className="font-mono text-slate-200">{d.reference}</span>
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {formatDateAO(d.createdAt)}
                      </div>
                      {d.rejectionReason && (
                        <div className="text-xs text-red-300">Motivo: {d.rejectionReason}</div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <div className="text-lg font-black text-emerald-400 tabular-nums mr-2">
                        +{formatKz(d.amount)}
                      </div>
                      {d.receiptProof && (
                        <button
                          type="button"
                          onClick={() =>
                            setReceiptPreview({
                              title: `Comprovativo — ${d.userName} (${formatKz(d.amount)})`,
                              src: d.receiptProof!
                            })
                          }
                          className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5 text-[#38BDF8]" />
                          <span>Comprovativo</span>
                        </button>
                      )}
                      {d.status === 'pendente' && (
                        <>
                          <button
                            type="button"
                            disabled={busyActionId === d.id}
                            onClick={async () => {
                              setBusyActionId(d.id);
                              try {
                                await approveDepositAsync(d.id);
                                notify(`Depósito de ${formatKz(d.amount)} aprovado!`);
                                refresh();
                              } catch (err: any) {
                                notify(err?.message || 'Erro ao aprovar depósito.', 'error');
                              } finally {
                                setBusyActionId(null);
                              }
                            }}
                            className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-black text-white cursor-pointer"
                          >
                            {busyActionId === d.id ? 'A guardar...' : 'Aprovar'}
                          </button>
                          <button
                            type="button"
                            disabled={busyActionId === d.id}
                            onClick={() =>
                              openRejectPrompt(
                                `Recusar depósito de ${d.userName}`,
                                'Indica o motivo da recusa...',
                                async reason => {
                                  setBusyActionId(d.id);
                                  try {
                                    await rejectDepositAsync(d.id, reason);
                                    notify('Depósito recusado.');
                                    refresh();
                                  } catch (err: any) {
                                    notify(err?.message || 'Erro ao recusar depósito.', 'error');
                                  } finally {
                                    setBusyActionId(null);
                                  }
                                }
                              )
                            }
                            className="px-3.5 py-2 rounded-xl bg-red-600/80 hover:bg-red-600 disabled:opacity-50 text-xs font-bold text-white cursor-pointer"
                          >
                            Recusar
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ---------------- TAB 3: SAQUES ---------------- */}
        {activeTab === 'saques' && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-4">
              <div>
                <h2 className="text-lg font-black text-white flex items-center gap-2">
                  <ArrowUpRight className="w-5 h-5 text-amber-400" />
                  <span>Gestão de Levantamentos / Saques ({withdrawals.length})</span>
                </h2>
                <p className="text-xs text-slate-400">
                  Verifica o IBAN e o titular antes de marcar o levantamento como processado.
                </p>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {(['pendente', 'processado', 'rejeitado', 'todos'] as const).map(f => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setWithdrawalFilter(f)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold capitalize cursor-pointer ${
                      withdrawalFilter === f
                        ? 'bg-[#2563EB] text-white'
                        : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>

            {filteredWithdrawals.length === 0 ? (
              <div className="p-8 rounded-2xl bg-[#101830] border border-slate-800 text-center text-xs text-slate-400 space-y-3">
                <div>Nenhum pedido de saque neste filtro.</div>
                {withdrawalFilter !== 'todos' && withdrawals.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setWithdrawalFilter('todos')}
                    className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-[#38BDF8] font-bold cursor-pointer"
                  >
                    Ver Todos ({withdrawals.length})
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                {filteredWithdrawals.map(w => (
                  <div
                    key={w.id}
                    className="p-4 rounded-2xl bg-[#101830] border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-black text-white">{w.userName}</span>
                        <span
                          className={`text-[10px] font-black px-2 py-0.5 rounded uppercase ${
                            w.status === 'processado'
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : w.status === 'pendente'
                              ? 'bg-amber-500/20 text-amber-300'
                              : 'bg-red-500/20 text-red-300'
                          }`}
                        >
                          {w.status}
                        </span>
                      </div>
                      <div className="text-xs text-slate-300">
                        Banco: <strong>{w.bankName}</strong> · Titular: <strong>{w.accountHolder}</strong>
                        {w.idNumber && (
                          <span className="ml-2 font-mono text-slate-400">· BI: {w.idNumber}</span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 text-xs font-mono text-[#38BDF8]">
                        <span>{w.iban}</span>
                        <button
                          type="button"
                          onClick={() => handleCopy(w.iban, w.id)}
                          className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                          title="Copiar IBAN"
                        >
                          {copiedId === w.id ? (
                            <Check className="w-3 h-3 text-emerald-400" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {formatDateAO(w.createdAt)}
                      </div>
                      {w.rejectionReason && (
                        <div className="text-xs text-red-300">Motivo: {w.rejectionReason}</div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <div className="text-lg font-black text-amber-400 tabular-nums mr-2">
                        {formatKz(w.amount)}
                      </div>
                      {w.status === 'pendente' && (
                        <>
                          <button
                            type="button"
                            disabled={busyActionId === w.id}
                            onClick={async () => {
                              setBusyActionId(w.id);
                              try {
                                await processWithdrawalAsync(w.id, 'processado');
                                notify(`Saque de ${formatKz(w.amount)} aprovado!`);
                                refresh();
                              } catch (err: any) {
                                notify(err?.message || 'Erro ao aprovar saque.', 'error');
                              } finally {
                                setBusyActionId(null);
                              }
                            }}
                            className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-black text-white cursor-pointer"
                          >
                            {busyActionId === w.id ? 'A guardar...' : 'Aprovar'}
                          </button>
                          <button
                            type="button"
                            disabled={busyActionId === w.id}
                            onClick={() =>
                              openRejectPrompt(
                                `Recusar saque de ${w.userName}`,
                                'Motivo da recusa...',
                                async reason => {
                                  setBusyActionId(w.id);
                                  try {
                                    await processWithdrawalAsync(w.id, 'rejeitado', reason);
                                    notify('Saque recusado.');
                                    refresh();
                                  } catch (err: any) {
                                    notify(err?.message || 'Erro ao recusar saque.', 'error');
                                  } finally {
                                    setBusyActionId(null);
                                  }
                                }
                              )
                            }
                            className="px-3.5 py-2 rounded-xl bg-red-600/80 hover:bg-red-600 disabled:opacity-50 text-xs font-bold text-white cursor-pointer"
                          >
                            Recusar
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ---------------- TAB 4: USERS & KYC ---------------- */}
        {activeTab === 'users' && (
          <div className="space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-800 pb-4">
              <div>
                <h2 className="text-lg font-black text-white flex items-center gap-2">
                  <Users className="w-5 h-5 text-[#38BDF8]" />
                  <span>Utilizadores, BI (KYC) &amp; Saldos ({nonAdminUsers.length})</span>
                </h2>
                <p className="text-xs text-slate-400">
                  Valida Bilhetes de Identidade, ajusta saldos manualmente, suspende ou remove contas.
                </p>
              </div>
              <div className="relative w-full md:w-64">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={userSearch}
                  onChange={e => setUserSearch(e.target.value)}
                  placeholder="Procurar nome, BI, telefone..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#101830] border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#38BDF8]"
                />
              </div>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              {(
                [
                  { id: 'todos', label: `Todos (${nonAdminUsers.length})` },
                  { id: 'em_processamento', label: `BI Pendente (${pendingUsers.length})` },
                  { id: 'ativo', label: `Ativos (${activeUsers.length})` },
                  { id: 'suspenso', label: 'Suspensos' },
                  { id: 'rejeitado', label: 'Rejeitados' }
                ] as const
              ).map(f => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setUserFilter(f.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                    userFilter === f.id
                      ? 'bg-[#2563EB] text-white'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {filteredUsers.length === 0 ? (
              <div className="p-8 rounded-2xl bg-[#101830] border border-slate-800 text-center text-xs text-slate-400">
                Nenhum utilizador encontrado.
              </div>
            ) : (
              <div className="space-y-3">
                {filteredUsers.map(u => {
                  const uWallet = getWallet(u.id);
                  return (
                    <div
                      key={u.id}
                      className="p-4 rounded-2xl bg-[#101830] border border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-black text-white">{u.name}</span>
                          <span
                            className={`text-[10px] font-black px-2 py-0.5 rounded uppercase ${
                              u.accountStatus === 'ativo'
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : u.accountStatus === 'em_processamento'
                                ? 'bg-amber-500/20 text-amber-300'
                                : u.accountStatus === 'suspenso'
                                ? 'bg-orange-500/20 text-orange-300'
                                : 'bg-red-500/20 text-red-300'
                            }`}
                          >
                            {u.accountStatus}
                          </span>
                          <span className="text-[11px] font-mono text-[#38BDF8]">
                            BI: {u.idNumber || 'Por vincular'}
                          </span>
                          {u.bankLinkStatus === 'aprovada' ? (
                            <span className="text-[10px] font-black px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                              BANCO APROVADO
                            </span>
                          ) : u.bankLinkStatus === 'em_analise' ? (
                            <span className="text-[10px] font-black px-2 py-0.5 rounded bg-amber-500/20 text-amber-300">
                              BANCO &amp; BI EM ANÁLISE
                            </span>
                          ) : u.bankLinkStatus === 'rejeitada' ? (
                            <span className="text-[10px] font-black px-2 py-0.5 rounded bg-red-500/20 text-red-300">
                              BANCO RECUSADO
                            </span>
                          ) : null}
                        </div>
                        <div className="text-xs text-slate-400">
                          {u.phone} · {u.email} · {u.city}, {u.province}
                        </div>
                        {u.iban && (
                          <div className="text-[11px] text-slate-300 flex items-center gap-1.5">
                            <Building2 className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
                            <span className="truncate">{u.bankName} · <span className="font-mono text-[#38BDF8]">{u.iban}</span></span>
                          </div>
                        )}
                        <div className="text-xs font-bold text-emerald-400 tabular-nums">
                          Saldo Disponível: {formatKz(uWallet.availableBalance)}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setBiModalUser(u)}
                          className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-white flex items-center gap-1 cursor-pointer"
                        >
                          <FileText className="w-3.5 h-3.5 text-[#38BDF8]" />
                          <span>Ver Banco &amp; BI</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setBalanceModalUser(u);
                            setBalanceType('add');
                            setBalanceAmount('');
                            setBalanceReason('');
                          }}
                          className="px-3 py-1.5 rounded-xl bg-[#2563EB] hover:bg-blue-500 text-xs font-bold text-white flex items-center gap-1 cursor-pointer"
                        >
                          <Wallet className="w-3.5 h-3.5" />
                          <span>Ajustar Saldo</span>
                        </button>

                        {isPendingBIUser(u) && (
                          <>
                            <button
                              type="button"
                              disabled={busyActionId === u.id}
                              onClick={async () => {
                                setBusyActionId(u.id);
                                try {
                                  await approveKYCAsync(u.id);
                                  notify(`BI e conta de ${u.name} aprovados!`);
                                  refresh();
                                } catch (err: any) {
                                  notify(err?.message || 'Erro ao aprovar BI.', 'error');
                                } finally {
                                  setBusyActionId(null);
                                }
                              }}
                              className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-black text-white cursor-pointer"
                            >
                              {busyActionId === u.id ? 'A aprovar...' : 'Aprovar BI'}
                            </button>
                            <button
                              type="button"
                              disabled={busyActionId === u.id}
                              onClick={() =>
                                openRejectPrompt(
                                  `Recusar BI de ${u.name}`,
                                  'Motivo da recusa do BI...',
                                  async reason => {
                                    setBusyActionId(u.id);
                                    try {
                                      await rejectKYCAsync(u.id, reason);
                                      notify(`BI de ${u.name} recusado.`, 'error');
                                      refresh();
                                    } catch (err: any) {
                                      notify(err?.message || 'Erro ao recusar BI.', 'error');
                                    } finally {
                                      setBusyActionId(null);
                                    }
                                  }
                                )
                              }
                              className="px-3 py-1.5 rounded-xl bg-red-600/80 hover:bg-red-600 disabled:opacity-50 text-xs font-bold text-white cursor-pointer"
                            >
                              Recusar BI
                            </button>
                          </>
                        )}

                        {u.accountStatus === 'ativo' && (
                          <button
                            type="button"
                            onClick={() =>
                              openRejectPrompt(
                                `Suspender conta de ${u.name}`,
                                'Motivo da suspensão...',
                                reason => {
                                  try {
                                    suspendUser(u.id, reason);
                                    notify(`Conta de ${u.name} suspensa.`);
                                    refresh();
                                  } catch (err: any) {
                                    notify(err?.message || 'Erro ao suspender conta.', 'error');
                                  }
                                }
                              )
                            }
                            className="px-3 py-1.5 rounded-xl bg-amber-600/80 hover:bg-amber-600 text-xs font-bold text-white flex items-center gap-1 cursor-pointer"
                          >
                            <Ban className="w-3.5 h-3.5" />
                            <span>Suspender</span>
                          </button>
                        )}

                        {u.accountStatus === 'suspenso' && (
                          <button
                            type="button"
                            onClick={() => {
                              try {
                                reactivateUser(u.id);
                                notify(`Conta de ${u.name} reativada!`);
                                refresh();
                              } catch (err: any) {
                                notify(err?.message || 'Erro ao reativar conta.', 'error');
                              }
                            }}
                            className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white cursor-pointer"
                          >
                            Reativar
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            try {
                              deleteUserAccount(u.id);
                              notify(`Conta de ${u.name} eliminada.`);
                              refresh();
                            } catch (err: any) {
                              notify(err?.message || 'Erro ao eliminar conta.', 'error');
                            }
                          }}
                          className="p-2 rounded-xl bg-red-950/80 hover:bg-red-800 border border-red-700/60 text-red-300 cursor-pointer"
                          title="Eliminar Conta"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ---------------- TAB 5: OPERAÇÕES (PEDIDOS, REVENDAS, NEGOCIAÇÕES) ---------------- */}
        {activeTab === 'operacoes' && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-4">
              <div>
                <h2 className="text-lg font-black text-white flex items-center gap-2">
                  <ShoppingBag className="w-5 h-5 text-purple-400" />
                  <span>Compras, Revendas P2P &amp; Negociações</span>
                </h2>
                <p className="text-xs text-slate-400">
                  Visualiza, compra e negoceia os produtos que os utilizadores estão a revender, e gere pedidos P2P.
                </p>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => setOpsSubTab('revendas')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                    opsSubTab === 'revendas'
                      ? 'bg-[#2563EB] text-white'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  Revendas dos Usuários ({listings.length})
                </button>
                <button
                  type="button"
                  onClick={() => setOpsSubTab('negociacoes')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                    opsSubTab === 'negociacoes'
                      ? 'bg-[#2563EB] text-white'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  Negociações ({negotiations.length})
                </button>
                <button
                  type="button"
                  onClick={() => setOpsSubTab('pedidos')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                    opsSubTab === 'pedidos'
                      ? 'bg-[#2563EB] text-white'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  Pedidos ({orders.length})
                </button>
              </div>
            </div>

            {/* Barra Carteira do Administrador para compras/negociações P2P */}
            {(opsSubTab === 'revendas' || opsSubTab === 'negociacoes') && (
              <div className="p-3.5 rounded-2xl bg-[#112456]/75 border border-blue-500/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-[#2563EB] flex items-center justify-center shrink-0">
                    <Wallet className="w-4 h-4 text-white" />
                  </div>
                  <div>
                    <div className="text-[10px] font-black uppercase tracking-wider text-[#38BDF8]">
                      Carteira do Administrador
                    </div>
                    <div className="text-sm font-black text-white tabular-nums">
                      Saldo Disponível: {formatKz(adminWallet.availableBalance)}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setBalanceModalUser(currentUser);
                    setBalanceType('add');
                    setBalanceAmount('100000');
                    setBalanceReason('Carregamento Carteira ADM');
                  }}
                  className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-[#38BDF8]/40 text-xs font-bold text-[#38BDF8] flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Carregar / Ajustar Saldo ADM</span>
                </button>
              </div>
            )}

            {opsSubTab === 'pedidos' && (
              <div className="space-y-3">
                {orders.length === 0 ? (
                  <div className="p-8 rounded-2xl bg-[#101830] border border-slate-800 text-center text-xs text-slate-400">
                    Nenhum pedido registado.
                  </div>
                ) : (
                  orders.map(ord => (
                    <div
                      key={ord.id}
                      className="p-4 rounded-2xl bg-[#101830] border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-black text-white">
                            {ord.items.map(i => `${i.quantity}x ${i.name}`).join(', ')}
                          </span>
                          <span className="text-[10px] font-black px-2 py-0.5 rounded bg-slate-800 text-[#38BDF8]">
                            {getOrderStatusLabel(ord.status)}
                          </span>
                        </div>
                        <div className="text-xs text-slate-400">
                          Comprador: <strong className="text-slate-200">{ord.buyerName}</strong> · Ref:{' '}
                          <span className="font-mono">{ord.paymentReference}</span>
                        </div>
                        <div className="text-xs font-bold text-emerald-400 tabular-nums">
                          {formatKz(ord.totalAmount)}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {ord.status === 'aguardando_aprovacao' ? (
                          <>
                            <button
                              type="button"
                              disabled={busyActionId === ord.id}
                              onClick={async () => {
                                setBusyActionId(ord.id);
                                try {
                                  await approveOrderAsync(ord.id);
                                  notify('Pedido aprovado e entregue ao cliente!');
                                  refresh();
                                } catch (err: any) {
                                  notify(err?.message || 'Erro ao aprovar pedido.', 'error');
                                } finally {
                                  setBusyActionId(null);
                                }
                              }}
                              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-black text-white cursor-pointer"
                            >
                              {busyActionId === ord.id ? 'A aprovar...' : 'Aprovar Pedido'}
                            </button>
                            <button
                              type="button"
                              disabled={busyActionId === ord.id}
                              onClick={() =>
                                openRejectPrompt(
                                  `Recusar pedido de ${ord.buyerName}`,
                                  'Motivo da recusa...',
                                  async reason => {
                                    setBusyActionId(ord.id);
                                    try {
                                      await rejectOrderAsync(ord.id, reason);
                                      notify('Pedido recusado.');
                                      refresh();
                                    } catch (err: any) {
                                      notify(err?.message || 'Erro ao recusar pedido.', 'error');
                                    } finally {
                                      setBusyActionId(null);
                                    }
                                  }
                                )
                              }
                              className="px-3.5 py-2 rounded-xl bg-red-600/80 hover:bg-red-600 disabled:opacity-50 text-xs font-bold text-white cursor-pointer"
                            >
                              Recusar
                            </button>
                          </>
                        ) : (
                          <select
                            value={ord.status}
                            onChange={e => {
                              updateOrderStatus(ord.id, e.target.value as OrderStatus);
                              notify('Estado do pedido atualizado.');
                              refresh();
                            }}
                            className="px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-xs font-bold text-white cursor-pointer"
                          >
                            <option value="pagamento_confirmado">Pagamento Confirmado</option>
                            <option value="em_preparacao">Em Preparação</option>
                            <option value="enviado">Enviado</option>
                            <option value="em_entrega">Em Entrega</option>
                            <option value="entregue">Entregue</option>
                            <option value="cancelado">Cancelado</option>
                          </select>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {opsSubTab === 'revendas' && (
              <div className="space-y-4">
                {/* Pesquisa e Filtros de Revendas */}
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {(
                      [
                        { id: 'todos', label: `Todos (${listings.length})` },
                        { id: 'ativo', label: `À Venda (${activeListings.length})` },
                        { id: 'pendente', label: `Pendentes (${pendingListings.length})` },
                        { id: 'vendido', label: `Vendidos (${soldListings.length})` }
                      ] as const
                    ).map(f => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setListingFilter(f.id)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                          listingFilter === f.id
                            ? 'bg-[#2563EB] text-white'
                            : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                  <div className="relative w-full md:w-64">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={listingSearch}
                      onChange={e => setListingSearch(e.target.value)}
                      placeholder="Procurar produto ou vendedor..."
                      className="w-full pl-8 pr-3 py-2 rounded-xl bg-[#101830] border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#38BDF8]"
                    />
                  </div>
                </div>

                {filteredListings.length === 0 ? (
                  <div className="p-8 rounded-2xl bg-[#101830] border border-slate-800 text-center text-xs text-slate-400">
                    Nenhum produto em revenda encontrado neste filtro.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {filteredListings.map(lst => {
                      const isMine = lst.sellerId === currentUser.id;
                      const adminNegsForListing = negotiations.filter(
                        n =>
                          n.listingId === lst.id &&
                          n.buyerId === currentUser.id &&
                          !['recusada', 'cancelada', 'concluida'].includes(n.status)
                      );
                      const canStartMoreNegs = adminNegsForListing.length < 5;
                      return (
                        <div
                          key={lst.id}
                          className="p-4 rounded-2xl bg-[#101830] border border-slate-800 hover:border-slate-700 flex flex-col lg:flex-row lg:items-center justify-between gap-4 transition-colors"
                        >
                          <div className="flex items-start gap-3.5 min-w-0">
                            <img
                              src={lst.imageUrl}
                              alt={lst.productName}
                              loading="lazy"
                              decoding="async"
                              onError={ev => {
                                ev.currentTarget.onerror = null;
                                ev.currentTarget.src =
                                  'https://images.unsplash.com/photo-1526738549149-8e07eca6c147?w=800&auto=format&fit=crop&q=80';
                              }}
                              className="w-16 h-16 rounded-xl object-cover shrink-0 border border-slate-700 bg-slate-900"
                            />
                            <div className="min-w-0 space-y-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-sm font-black text-white truncate">
                                  {lst.productName}
                                </span>
                                <span
                                  className={`text-[10px] font-black px-2 py-0.5 rounded uppercase ${
                                    lst.status === 'ativo'
                                      ? 'bg-emerald-500/20 text-emerald-300'
                                      : lst.status === 'pendente'
                                      ? 'bg-amber-500/20 text-amber-300'
                                      : lst.status === 'vendido'
                                      ? 'bg-purple-500/20 text-purple-300'
                                      : 'bg-slate-800 text-slate-300'
                                  }`}
                                >
                                  {lst.status === 'ativo' ? 'À Venda' : lst.status}
                                </span>
                                {lst.selectedColor && (
                                  <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                                    Cor: {lst.selectedColor}
                                  </span>
                                )}
                                {lst.status === 'ativo' && (
                                  <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-blue-500/15 text-[#38BDF8]">
                                    {lst.allowNegotiation ? 'Aceita Negociação' : 'Preço Fixo'}
                                  </span>
                                )}
                              </div>
                              <div className="text-xs text-slate-300 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span>
                                  Vendedor: <strong className="text-white">{lst.sellerName}</strong>
                                </span>
                                <span className="text-slate-600">·</span>
                                <span>
                                  Original:{' '}
                                  <span className="text-slate-400 line-through tabular-nums">
                                    {formatKz(lst.originalPrice)}
                                  </span>
                                </span>
                                <span className="text-slate-600">·</span>
                                <span className="text-amber-400 font-black tabular-nums">
                                  Revenda: {formatKz(lst.listingPrice)}
                                </span>
                              </div>
                              {lst.customDescription && (
                                <p className="text-[11px] text-slate-400 line-clamp-2">
                                  {lst.customDescription}
                                </p>
                              )}
                              {adminNegsForListing.length > 0 && (
                                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                                  {adminNegsForListing.map((negItem, idx) => (
                                    <button
                                      key={negItem.id}
                                      type="button"
                                      onClick={() => {
                                        setActiveNegId(negItem.id);
                                        setNegCounterOpen(false);
                                        setNegCounterValue(String(negItem.currentProposedPrice));
                                        setNegChatInput('');
                                      }}
                                      className="inline-flex items-center gap-1.5 text-[11px] font-bold text-amber-300 hover:text-amber-200 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 px-2.5 py-1 rounded-lg cursor-pointer transition-colors"
                                    >
                                      <MessageSquare className="w-3 h-3 shrink-0" />
                                      <span>
                                        #{idx + 1} {negItem.buyerName}: {formatKz(negItem.currentProposedPrice)}
                                      </span>
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {lst.status === 'pendente' && (
                              <>
                                <button
                                  type="button"
                                  disabled={busyActionId === lst.id}
                                  onClick={async () => {
                                    setBusyActionId(lst.id);
                                    try {
                                      await approveResaleListingAsync(lst.id);
                                      notify('Anúncio aprovado no Mercado P2P!');
                                      refresh();
                                    } catch (err: any) {
                                      notify(err?.message || 'Erro ao aprovar anúncio.', 'error');
                                    } finally {
                                      setBusyActionId(null);
                                    }
                                  }}
                                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-black text-white cursor-pointer"
                                >
                                  {busyActionId === lst.id ? 'A aprovar...' : 'Aprovar'}
                                </button>
                                <button
                                  type="button"
                                  disabled={busyActionId === lst.id}
                                  onClick={() =>
                                    openRejectPrompt(
                                      `Recusar anúncio "${lst.productName}"`,
                                      'Motivo da recusa...',
                                      async reason => {
                                        setBusyActionId(lst.id);
                                        try {
                                          await rejectResaleListingAsync(lst.id, reason);
                                          notify('Anúncio recusado.');
                                          refresh();
                                        } catch (err: any) {
                                          notify(err?.message || 'Erro ao recusar anúncio.', 'error');
                                        } finally {
                                          setBusyActionId(null);
                                        }
                                      }
                                    )
                                  }
                                  className="px-3.5 py-2 rounded-xl bg-red-600/80 hover:bg-red-600 disabled:opacity-50 text-xs font-bold text-white cursor-pointer"
                                >
                                  Recusar
                                </button>
                              </>
                            )}

                            {lst.status === 'ativo' && !isMine && (
                              <>
                                <button
                                  type="button"
                                  disabled={!canStartMoreNegs}
                                  onClick={() => {
                                    setProposeListing(lst);
                                    setProposeBuyerName('');
                                    setProposePrice(String(Math.round(lst.listingPrice * 0.9)));
                                    setProposeMessage(
                                      `Olá ${lst.sellerName}, tenho interesse em adquirir "${lst.productName}" pelo valor proposto.`
                                    );
                                  }}
                                  className="px-3.5 py-2 rounded-xl bg-[#112456] hover:bg-[#193375] disabled:opacity-50 disabled:cursor-not-allowed border border-[#38BDF8]/50 text-[#38BDF8] text-xs font-black flex items-center gap-1.5 cursor-pointer"
                                >
                                  <Tag className="w-3.5 h-3.5" />
                                  <span>
                                    {canStartMoreNegs
                                      ? `Nova Proposta (${adminNegsForListing.length}/5)`
                                      : 'Limite (5/5)'}
                                  </span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() =>
                                    setBuyListingConfirm({
                                      listing: lst,
                                      price: lst.listingPrice
                                    })
                                  }
                                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer shadow-md shadow-emerald-600/20"
                                >
                                  <ShoppingBag className="w-3.5 h-3.5" />
                                  <span>Comprar ({formatKz(lst.listingPrice)})</span>
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {opsSubTab === 'negociacoes' && (
              <div className="space-y-4">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {(
                    [
                      { id: 'todas', label: `Todas (${negotiations.length})` },
                      { id: 'minhas', label: `Minhas Negociações (${myAdminNegs.length})` },
                      { id: 'em_curso', label: `Em Curso (${openNegs.length})` },
                      { id: 'aguardando_adm', label: `Aguardando Adm (${pendingNegs.length})` }
                    ] as const
                  ).map(f => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setNegFilter(f.id)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                        negFilter === f.id
                          ? 'bg-[#2563EB] text-white'
                          : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                {filteredNegotiations.length === 0 ? (
                  <div className="p-8 rounded-2xl bg-[#101830] border border-slate-800 text-center text-xs text-slate-400">
                    Nenhuma negociação registada neste filtro.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {filteredNegotiations.map(neg => {
                      const isAdminBuyer = neg.buyerId === currentUser.id;
                      const sellerResponded =
                        isAdminBuyer &&
                        neg.lastOfferBy === 'seller' &&
                        neg.status === 'contraproposta';
                      return (
                        <div
                          key={neg.id}
                          className={`p-4 rounded-2xl bg-[#101830] border flex flex-col lg:flex-row lg:items-center justify-between gap-4 ${
                            sellerResponded ? 'border-amber-400/70' : 'border-slate-800'
                          }`}
                        >
                          <div className="flex items-start gap-3 min-w-0">
                            <img
                              src={neg.productImage}
                              alt={neg.productName}
                              loading="lazy"
                              decoding="async"
                              onError={ev => {
                                ev.currentTarget.onerror = null;
                                ev.currentTarget.src =
                                  'https://images.unsplash.com/photo-1526738549149-8e07eca6c147?w=800&auto=format&fit=crop&q=80';
                              }}
                              className="w-14 h-14 rounded-xl object-cover shrink-0 border border-slate-700 bg-slate-900"
                            />
                            <div className="space-y-1 min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-sm font-black text-white truncate">
                                  {neg.productName}
                                </span>
                                <span
                                  className={`text-[10px] font-black px-2 py-0.5 rounded uppercase ${
                                    neg.status === 'aceite'
                                      ? 'bg-emerald-500/20 text-emerald-300'
                                      : neg.status === 'contraproposta'
                                      ? 'bg-amber-500/20 text-amber-300'
                                      : neg.status === 'concluida'
                                      ? 'bg-blue-500/20 text-[#38BDF8]'
                                      : neg.status === 'recusada' || neg.status === 'cancelada'
                                      ? 'bg-red-500/20 text-red-300'
                                      : 'bg-slate-800 text-amber-300'
                                  }`}
                                >
                                  {neg.status}
                                </span>
                                {isAdminBuyer && (
                                  <span className="text-[10px] font-black px-2 py-0.5 rounded bg-[#2563EB]/30 text-[#38BDF8]">
                                    Tua Proposta
                                  </span>
                                )}
                                {sellerResponded && (
                                  <span className="text-[10px] font-black px-2 py-0.5 rounded bg-amber-400 text-neutral-950">
                                    Vendedor Respondeu!
                                  </span>
                                )}
                              </div>
                              <div className="text-xs text-slate-400">
                                Comprador: <strong className="text-slate-200">{neg.buyerName}</strong> · Vendedor:{' '}
                                <strong className="text-slate-200">{neg.sellerName}</strong>
                              </div>
                              <div className="text-xs text-slate-300 flex flex-wrap items-center gap-2">
                                <span>
                                  Anunciado:{' '}
                                  <span className="line-through text-slate-500 tabular-nums">
                                    {formatKz(neg.listedPrice)}
                                  </span>
                                </span>
                                <span>·</span>
                                <span>
                                  Proposta Atual:{' '}
                                  <strong className="text-amber-400 tabular-nums">
                                    {formatKz(neg.currentProposedPrice)}
                                  </strong>
                                </span>
                                <span>·</span>
                                <span className="text-slate-400">
                                  {neg.messages?.length || 0} mensagens
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setActiveNegId(neg.id);
                                setNegCounterOpen(false);
                                setNegCounterValue(String(neg.currentProposedPrice));
                                setNegChatInput('');
                              }}
                              className="px-3.5 py-2 rounded-xl bg-[#2563EB] hover:bg-blue-500 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer"
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                              <span>Ver Chat / Negociar</span>
                            </button>

                            {(() => {
                              const lstForNeg = listings.find(l => l.id === neg.listingId);
                              if (!lstForNeg || lstForNeg.status !== 'ativo' || lstForNeg.sellerId === currentUser.id) {
                                return null;
                              }
                              const openCount = negotiations.filter(
                                x =>
                                  x.listingId === lstForNeg.id &&
                                  x.buyerId === currentUser.id &&
                                  !['recusada', 'cancelada', 'concluida'].includes(x.status)
                              ).length;
                              if (openCount >= 5) return null;
                              return (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setProposeListing(lstForNeg);
                                    setProposeBuyerName('');
                                    setProposePrice(String(Math.round(lstForNeg.listingPrice * 0.9)));
                                    setProposeMessage(
                                      `Olá ${lstForNeg.sellerName}, tenho interesse em adquirir "${lstForNeg.productName}" pelo valor proposto.`
                                    );
                                  }}
                                  className="px-3 py-2 rounded-xl bg-[#112456] hover:bg-[#193375] border border-[#38BDF8]/50 text-[#38BDF8] text-xs font-black flex items-center gap-1.5 cursor-pointer"
                                >
                                  <Tag className="w-3.5 h-3.5" />
                                  <span>+ Nova ({openCount}/5)</span>
                                </button>
                              );
                            })()}

                            {isAdminBuyer && neg.status === 'aceite' && (
                              <button
                                type="button"
                                onClick={() => {
                                  const targetLst = listings.find(l => l.id === neg.listingId);
                                  if (!targetLst) {
                                    notify('Anúncio associado não encontrado.', 'error');
                                    return;
                                  }
                                  setBuyListingConfirm({
                                    listing: targetLst,
                                    price: neg.currentProposedPrice,
                                    negotiationId: neg.id
                                  });
                                }}
                                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black cursor-pointer"
                              >
                                Comprar ({formatKz(neg.currentProposedPrice)})
                              </button>
                            )}

                            {neg.status === 'aguardando_adm' && (
                              <>
                                <button
                                  type="button"
                                  disabled={busyActionId === neg.id}
                                  onClick={async () => {
                                    setBusyActionId(neg.id);
                                    try {
                                      await approveNegotiationProposalAsync(neg.id);
                                      notify('Proposta aprovada!');
                                      refresh();
                                    } catch (err: any) {
                                      notify(err?.message || 'Erro ao aprovar proposta.', 'error');
                                    } finally {
                                      setBusyActionId(null);
                                    }
                                  }}
                                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-black text-white cursor-pointer"
                                >
                                  {busyActionId === neg.id ? 'A aprovar...' : 'Aprovar'}
                                </button>
                                <button
                                  type="button"
                                  disabled={busyActionId === neg.id}
                                  onClick={() =>
                                    openRejectPrompt(
                                      `Recusar proposta de ${neg.buyerName}`,
                                      'Motivo...',
                                      async reason => {
                                        setBusyActionId(neg.id);
                                        try {
                                          await rejectNegotiationProposalAsync(neg.id, reason);
                                          notify('Proposta recusada.');
                                          refresh();
                                        } catch (err: any) {
                                          notify(err?.message || 'Erro ao recusar proposta.', 'error');
                                        } finally {
                                          setBusyActionId(null);
                                        }
                                      }
                                    )
                                  }
                                  className="px-3.5 py-2 rounded-xl bg-red-600/80 hover:bg-red-600 disabled:opacity-50 text-xs font-bold text-white cursor-pointer"
                                >
                                  Recusar
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ---------------- TAB 6: AJUSTES (SUPORTE JENIFFER & CATÁLOGO) ---------------- */}
        {activeTab === 'ajustes' && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-4">
              <div>
                <h2 className="text-lg font-black text-white flex items-center gap-2">
                  <Settings className="w-5 h-5 text-[#38BDF8]" />
                  <span>Ajustes, Atendimento &amp; Catálogo Oficial</span>
                </h2>
                <p className="text-xs text-slate-400">
                  Responde a clientes encaminhados pela Assistente Jeniffer e gere os produtos oficiais.
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSettingsSubTab('suporte')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                    settingsSubTab === 'suporte'
                      ? 'bg-[#2563EB] text-white'
                      : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  Atendimento ({conversations.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSettingsSubTab('catalogo')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                    settingsSubTab === 'catalogo'
                      ? 'bg-[#2563EB] text-white'
                      : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  Catálogo ({products.length})
                </button>
              </div>
            </div>

            {settingsSubTab === 'suporte' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <div className="lg:col-span-5 space-y-2 max-h-[420px] overflow-y-auto pr-1">
                  {conversations.length === 0 ? (
                    <div className="p-6 rounded-2xl bg-[#101830] border border-slate-800 text-center text-xs text-slate-400">
                      Nenhuma conversa de suporte ainda.
                    </div>
                  ) : (
                    conversations.map(conv => (
                      <button
                        key={conv.id}
                        type="button"
                        onClick={() => {
                          setSelectedConvId(conv.id);
                          markAssistantConversationRead(conv.id, 'admin');
                        }}
                        className={`w-full text-left p-3.5 rounded-2xl border transition-all cursor-pointer ${
                          selectedConv?.id === conv.id
                            ? 'bg-[#112456] border-[#2563EB]'
                            : 'bg-[#101830] border-slate-800 hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-black text-white truncate">
                            {conv.userName}
                          </span>
                          <span
                            className={`text-[9px] font-black px-2 py-0.5 rounded uppercase ${
                              conv.status === 'aguardando_adm'
                                ? 'bg-orange-500/25 text-orange-300'
                                : conv.status === 'resolvido'
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : 'bg-blue-500/20 text-blue-300'
                            }`}
                          >
                            {conv.status}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-400 truncate mt-1">
                          {conv.lastMessagePreview || conv.title}
                        </p>
                      </button>
                    ))
                  )}
                </div>

                <div className="lg:col-span-7 rounded-2xl bg-[#101830] border border-slate-800 flex flex-col h-[420px] overflow-hidden">
                  {!selectedConv ? (
                    <div className="flex-1 flex items-center justify-center text-xs text-slate-500">
                      Seleciona uma conversa para responder ao cliente.
                    </div>
                  ) : (
                    <>
                      <div className="p-3.5 border-b border-slate-800 flex items-center justify-between gap-2">
                        <div>
                          <div className="text-xs font-black text-white">{selectedConv.userName}</div>
                          <div className="text-[10px] text-slate-400">
                            {selectedConv.userPhone} · {selectedConv.userProvince}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            adminUpdateAssistantStatus(
                              selectedConv.id,
                              selectedConv.status === 'resolvido' ? 'ativo' : 'resolvido'
                            );
                            notify('Estado do atendimento atualizado.');
                            refresh();
                          }}
                          className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-bold text-emerald-400 cursor-pointer"
                        >
                          {selectedConv.status === 'resolvido' ? 'Reabrir' : 'Marcar Resolvido'}
                        </button>
                      </div>
                      <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
                        {selectedConv.messages.map(m => (
                          <div
                            key={m.id}
                            className={`flex flex-col ${
                              m.sender === 'admin' ? 'items-end' : 'items-start'
                            }`}
                          >
                            <span className="text-[10px] text-slate-500 mb-0.5 px-1">
                              {m.senderName}
                            </span>
                            <div
                              className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-xs leading-relaxed ${
                                m.sender === 'admin'
                                  ? 'bg-[#2563EB] text-white'
                                  : m.sender === 'jeniffer'
                                  ? 'bg-slate-800 text-slate-200 border border-slate-700'
                                  : 'bg-slate-900 text-white border border-slate-700'
                              }`}
                            >
                              {m.text}
                            </div>
                          </div>
                        ))}
                      </div>
                      <form
                        onSubmit={e => {
                          e.preventDefault();
                          if (!replyText.trim()) return;
                          adminReplyAssistantConversation(
                            selectedConv.id,
                            currentUser,
                            replyText.trim()
                          );
                          setReplyText('');
                          notify('Resposta enviada ao cliente!');
                          refresh();
                        }}
                        className="p-3 border-t border-slate-800 flex items-center gap-2"
                      >
                        <input
                          type="text"
                          value={replyText}
                          onChange={e => setReplyText(e.target.value)}
                          placeholder="Escreve a resposta oficial do Administrador..."
                          className="flex-1 px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#38BDF8]"
                        />
                        <button
                          type="submit"
                          disabled={!replyText.trim()}
                          className="px-3.5 py-2 rounded-xl bg-[#2563EB] hover:bg-blue-500 text-white text-xs font-black flex items-center gap-1 cursor-pointer disabled:opacity-40"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>Enviar</span>
                        </button>
                      </form>
                    </>
                  )}
                </div>
              </div>
            )}

            {settingsSubTab === 'catalogo' && (
              <div className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <span className="text-xs font-bold text-slate-300">
                    Produtos Oficiais do Catálogo ({filteredCatalogProducts.length}/{products.length})
                  </span>
                  <div className="flex items-center gap-2 flex-wrap">
                    <div className="relative flex-1 sm:w-52">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={catalogSearch}
                        onChange={e => {
                          setCatalogSearch(e.target.value);
                          setCatalogLimit(30);
                        }}
                        placeholder="Filtrar catálogo..."
                        className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-[#101830] border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#38BDF8]"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={seedingCatalog}
                      onClick={async () => {
                        setSeedingCatalog(true);
                        try {
                          const added = await seedStarterCatalogToFirestore();
                          if (added > 0) {
                            notify(`${added} produtos importados para o Cloud Firestore!`);
                          } else {
                            notify('Todos os produtos iniciais já estão no Cloud Firestore.');
                          }
                          refresh();
                        } catch (err: any) {
                          notify(err?.message || 'Erro ao importar catálogo inicial.', 'error');
                        } finally {
                          setSeedingCatalog(false);
                        }
                      }}
                      className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${seedingCatalog ? 'animate-spin' : ''}`} />
                      <span>{seedingCatalog ? 'A importar...' : 'Importar Catálogo Inicial'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsNewProduct(true);
                        setEditingProduct({
                          name: '',
                          brand: 'BABA Official',
                          category: 'computadores_eletronicos',
                          officialPrice: 25000,
                          suggestedResalePrice: 35000,
                          stock: 50,
                          status: 'disponivel',
                          imageUrl: '',
                          description: ''
                        });
                      }}
                      className="px-3.5 py-2 rounded-xl bg-[#2563EB] hover:bg-blue-500 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      <Plus className="w-4 h-4" />
                      <span>Novo Produto</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-[460px] overflow-y-auto pr-1">
                  {filteredCatalogProducts.slice(0, catalogLimit).map(prod => (
                    <div
                      key={prod.id}
                      className="p-3 rounded-2xl bg-[#101830] border border-slate-800 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <img
                          src={prod.imageUrl}
                          alt={prod.name}
                          loading="lazy"
                          decoding="async"
                          className="w-12 h-12 rounded-xl object-cover shrink-0 border border-slate-700"
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-white truncate">{prod.name}</div>
                          <div className="text-[11px] text-[#38BDF8] font-black tabular-nums">
                            {formatKz(prod.officialPrice)} · Stock: {prod.stock}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setIsNewProduct(false);
                          setEditingProduct({ ...prod });
                        }}
                        className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer shrink-0"
                        title="Editar Produto"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                {filteredCatalogProducts.length > catalogLimit && (
                  <button
                    type="button"
                    onClick={() => setCatalogLimit(l => l + 30)}
                    className="w-full py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-[#38BDF8] cursor-pointer"
                  >
                    Mostrar mais produtos ({filteredCatalogProducts.length - catalogLimit} restantes)
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* ============================================================ */}
      {/* MODAL DE VISUALIZAÇÃO DO BI */}
      {/* ============================================================ */}
      {biModalUser && (
        <div
          onClick={() => setBiModalUser(null)}
          className="fixed inset-0 z-[100] bg-black/85 flex items-center justify-center p-4"
        >
          <div
            onClick={e => e.stopPropagation()}
            className="bg-[#0A1026] border border-blue-500/50 rounded-3xl max-w-2xl w-full p-5 sm:p-6 space-y-4 text-white shadow-2xl max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-black text-white">
                  Conta Bancária &amp; BI — {biModalUser.name}
                </h3>
                <p className="text-xs font-mono text-[#38BDF8]">
                  BI: {biModalUser.idNumber || 'Ainda não vinculado'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBiModalUser(null)}
                className="p-1.5 rounded-xl bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {(biModalUser.bankName || biModalUser.iban || biModalUser.accountHolder) && (
              <div className="p-3.5 rounded-2xl bg-slate-900/90 border border-blue-500/35 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Banco</span>
                  <span className="font-bold text-white">{biModalUser.bankName || '—'}</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">IBAN</span>
                  <span className="font-mono font-bold text-[#38BDF8] break-all">{biModalUser.iban || '—'}</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Titular</span>
                  <span className="font-bold text-white">{biModalUser.accountHolder || biModalUser.name}</span>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <div className="text-xs font-bold text-slate-300">Frente do BI</div>
                <div className="aspect-[16/10] rounded-xl overflow-hidden bg-slate-950 border border-slate-700 flex items-center justify-center">
                  {biModalUser.idCardFront ? (
                    <img
                      src={biModalUser.idCardFront}
                      alt="Frente BI"
                      decoding="async"
                      className="w-full h-full object-contain"
                    />
                  ) : (
                    <span className="text-xs text-slate-500">Sem imagem</span>
                  )}
                </div>
              </div>
              <div className="space-y-1.5">
                <div className="text-xs font-bold text-slate-300">Verso do BI</div>
                <div className="aspect-[16/10] rounded-xl overflow-hidden bg-slate-950 border border-slate-700 flex items-center justify-center">
                  {biModalUser.idCardBack ? (
                    <img
                      src={biModalUser.idCardBack}
                      alt="Verso BI"
                      decoding="async"
                      className="w-full h-full object-contain"
                    />
                  ) : (
                    <span className="text-xs text-slate-500">Sem imagem</span>
                  )}
                </div>
              </div>
            </div>

            {isPendingBIUser(biModalUser) && (
              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  disabled={busyActionId === biModalUser.id}
                  onClick={async () => {
                    const target = biModalUser;
                    setBusyActionId(target.id);
                    try {
                      await approveKYCAsync(target.id);
                      notify(`Conta bancária e BI de ${target.name} aprovados!`);
                      setBiModalUser(null);
                      refresh();
                    } catch (err: any) {
                      notify(err?.message || 'Erro ao aprovar BI.', 'error');
                    } finally {
                      setBusyActionId(null);
                    }
                  }}
                  className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-black text-white cursor-pointer"
                >
                  {busyActionId === biModalUser.id
                    ? 'A aprovar...'
                    : biModalUser.bankLinkStatus === 'em_analise'
                    ? 'Aprovar Banco & BI'
                    : 'Aprovar BI & Ativar Conta'}
                </button>
                <button
                  type="button"
                  disabled={busyActionId === biModalUser.id}
                  onClick={() => {
                    const target = biModalUser;
                    setBiModalUser(null);
                    openRejectPrompt(
                      `Recusar BI de ${target.name}`,
                      'Indica o motivo da recusa...',
                      async reason => {
                        setBusyActionId(target.id);
                        try {
                          await rejectKYCAsync(target.id, reason);
                          notify(`BI de ${target.name} recusado.`, 'error');
                          refresh();
                        } catch (err: any) {
                          notify(err?.message || 'Erro ao recusar BI.', 'error');
                        } finally {
                          setBusyActionId(null);
                        }
                      }
                    );
                  }}
                  className="flex-1 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 disabled:opacity-50 text-xs font-black text-white cursor-pointer"
                >
                  Recusar BI
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ============================================================ */}
      {/* MODAL DE AJUSTE DE SALDO MANUAL */}
      {/* ============================================================ */}
      {balanceModalUser && (
        <div
          onClick={() => setBalanceModalUser(null)}
          className="fixed inset-0 z-[100] bg-black/85 flex items-center justify-center p-4"
        >
          <form
            onClick={e => e.stopPropagation()}
            onSubmit={handleBalanceSubmit}
            className="bg-[#0A1026] border border-blue-500/50 rounded-3xl max-w-md w-full p-5 sm:p-6 space-y-4 text-white shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-black text-white">Ajustar Saldo da Carteira</h3>
                <p className="text-xs text-slate-400">{balanceModalUser.name}</p>
              </div>
              <button
                type="button"
                onClick={() => setBalanceModalUser(null)}
                className="p-1.5 rounded-xl bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setBalanceType('add')}
                className={`py-2.5 rounded-xl text-xs font-black cursor-pointer ${
                  balanceType === 'add'
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-800 text-slate-300'
                }`}
              >
                + Adicionar Saldo
              </button>
              <button
                type="button"
                onClick={() => setBalanceType('remove')}
                className={`py-2.5 rounded-xl text-xs font-black cursor-pointer ${
                  balanceType === 'remove'
                    ? 'bg-red-600 text-white'
                    : 'bg-slate-800 text-slate-300'
                }`}
              >
                - Debitar Saldo
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-300 font-bold mb-1">Montante (Kz): *</label>
                <input
                  type="number"
                  value={balanceAmount}
                  onChange={e => setBalanceAmount(e.target.value)}
                  min="1"
                  required
                  placeholder="Ex: 10000"
                  className="w-full p-2.5 rounded-xl bg-[#101830] border border-slate-700 text-white font-bold tabular-nums focus:outline-none focus:border-[#38BDF8]"
                />
              </div>
              <div>
                <label className="block text-slate-300 font-bold mb-1">Motivo / Nota:</label>
                <input
                  type="text"
                  value={balanceReason}
                  onChange={e => setBalanceReason(e.target.value)}
                  placeholder="Ex: Bónus ou correção administrativa"
                  className="w-full p-2.5 rounded-xl bg-[#101830] border border-slate-700 text-white focus:outline-none focus:border-[#38BDF8]"
                />
              </div>
            </div>

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setBalanceModalUser(null)}
                className="flex-1 py-2.5 rounded-xl bg-slate-800 text-slate-300 text-xs font-bold cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="flex-1 py-2.5 rounded-xl bg-[#2563EB] hover:bg-blue-500 text-white text-xs font-black cursor-pointer"
              >
                Confirmar Ajuste
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ============================================================ */}
      {/* MODAL DE COMPROVATIVO */}
      {/* ============================================================ */}
      {receiptPreview && (
        <div
          onClick={() => setReceiptPreview(null)}
          className="fixed inset-0 z-[100] bg-black/90 flex items-center justify-center p-4"
        >
          <div
            onClick={e => e.stopPropagation()}
            className="bg-[#0A1026] border border-blue-500/50 rounded-3xl max-w-xl w-full p-4 space-y-3 text-white shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
              <span className="text-xs font-black text-white">{receiptPreview.title}</span>
              <button
                type="button"
                onClick={() => setReceiptPreview(null)}
                className="p-1.5 rounded-xl bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="rounded-2xl overflow-hidden bg-slate-950 border border-slate-800 flex flex-col items-center justify-center max-h-[72vh]">
              {receiptPreview.src.startsWith('data:application/pdf') ? (
                <div className="w-full flex flex-col items-center gap-3 p-3">
                  <iframe
                    src={receiptPreview.src}
                    title={receiptPreview.title}
                    className="w-full h-[55vh] rounded-xl bg-white"
                  />
                  <a
                    href={receiptPreview.src}
                    download="comprovativo-baba.pdf"
                    className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-blue-500 text-xs font-black text-white"
                  >
                    Descarregar Comprovativo PDF
                  </a>
                </div>
              ) : (
                <img
                  src={receiptPreview.src}
                  alt={receiptPreview.title}
                  decoding="async"
                  className="max-w-full max-h-[68vh] object-contain"
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* ============================================================ */}
      {/* MODAL DE RECUSA / SUSPENSÃO */}
      {/* ============================================================ */}
      {rejectModal && (
        <div
          onClick={() => !rejectBusy && setRejectModal(null)}
          className="fixed inset-0 z-[100] bg-black/85 flex items-center justify-center p-4"
        >
          <form
            onClick={e => e.stopPropagation()}
            onSubmit={async e => {
              e.preventDefault();
              if (!rejectReason.trim() || rejectBusy) return;
              setRejectBusy(true);
              try {
                await rejectModal.onConfirm(rejectReason.trim());
                setRejectModal(null);
              } finally {
                setRejectBusy(false);
              }
            }}
            className="bg-[#0A1026] border border-red-500/50 rounded-3xl max-w-md w-full p-5 space-y-4 text-white shadow-2xl"
          >
            <h3 className="text-base font-black text-white">{rejectModal.title}</h3>
            <textarea
              value={rejectReason}
              onChange={e => setRejectReason(e.target.value)}
              rows={3}
              required
              disabled={rejectBusy}
              placeholder={rejectModal.placeholder}
              className="w-full p-3 rounded-xl bg-[#101830] border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-red-400"
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={rejectBusy}
                onClick={() => setRejectModal(null)}
                className="flex-1 py-2.5 rounded-xl bg-slate-800 text-slate-300 text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={rejectBusy}
                className="flex-1 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-black cursor-pointer disabled:opacity-50"
              >
                {rejectBusy ? 'A processar...' : 'Confirmar'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ============================================================ */}
      {/* MODAL DE EDITAR / CRIAR PRODUTO OFICIAL */}
      {/* ============================================================ */}
      {editingProduct && (
        <div
          onClick={() => setEditingProduct(null)}
          className="fixed inset-0 z-[100] bg-black/85 flex items-center justify-center p-4 overflow-y-auto"
        >
          <form
            onClick={e => e.stopPropagation()}
            onSubmit={handleSaveProduct}
            className="bg-[#0A1026] border border-blue-500/50 rounded-3xl max-w-lg w-full p-5 sm:p-6 space-y-3.5 text-white shadow-2xl my-auto text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-base font-black text-white">
                {isNewProduct ? 'Adicionar Produto Oficial' : 'Editar Produto Oficial'}
              </h3>
              <button
                type="button"
                onClick={() => setEditingProduct(null)}
                className="p-1.5 rounded-xl bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-slate-300 font-bold mb-1">Nome do Produto: *</label>
              <input
                type="text"
                value={editingProduct.name || ''}
                onChange={e => setEditingProduct({ ...editingProduct, name: e.target.value })}
                required
                className="w-full p-2.5 rounded-xl bg-[#101830] border border-slate-700 text-white"
              />
            </div>

            <div>
              <label className="block text-slate-300 font-bold mb-1">Categoria: *</label>
              <select
                value={editingProduct.category || 'computadores_eletronicos'}
                onChange={e => setEditingProduct({ ...editingProduct, category: e.target.value })}
                className="w-full p-2.5 rounded-xl bg-[#101830] border border-slate-700 text-white"
              >
                {CATEGORIES.map(cat => (
                  <option key={cat.id} value={cat.id}>
                    {cat.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-300 font-bold mb-1">Preço Oficial (Kz): *</label>
                <input
                  type="number"
                  value={editingProduct.officialPrice || 0}
                  onChange={e =>
                    setEditingProduct({ ...editingProduct, officialPrice: Number(e.target.value) })
                  }
                  required
                  className="w-full p-2.5 rounded-xl bg-[#101830] border border-slate-700 text-white tabular-nums"
                />
              </div>
              <div>
                <label className="block text-slate-300 font-bold mb-1">Revenda Sugerida (Kz):</label>
                <input
                  type="number"
                  value={editingProduct.suggestedResalePrice || 0}
                  onChange={e =>
                    setEditingProduct({
                      ...editingProduct,
                      suggestedResalePrice: Number(e.target.value)
                    })
                  }
                  className="w-full p-2.5 rounded-xl bg-[#101830] border border-slate-700 text-white tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-300 font-bold mb-1">Stock:</label>
                <input
                  type="number"
                  value={editingProduct.stock ?? 0}
                  onChange={e =>
                    setEditingProduct({ ...editingProduct, stock: Number(e.target.value) })
                  }
                  className="w-full p-2.5 rounded-xl bg-[#101830] border border-slate-700 text-white tabular-nums"
                />
              </div>
              <div>
                <label className="block text-slate-300 font-bold mb-1">Marca:</label>
                <input
                  type="text"
                  value={editingProduct.brand || ''}
                  onChange={e => setEditingProduct({ ...editingProduct, brand: e.target.value })}
                  className="w-full p-2.5 rounded-xl bg-[#101830] border border-slate-700 text-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-slate-300 font-bold mb-1">URL da Imagem:</label>
              <input
                type="text"
                value={editingProduct.imageUrl || ''}
                onChange={e => setEditingProduct({ ...editingProduct, imageUrl: e.target.value })}
                className="w-full p-2.5 rounded-xl bg-[#101830] border border-slate-700 text-white"
              />
            </div>

            <div>
              <label className="block text-slate-300 font-bold mb-1">Descrição:</label>
              <textarea
                rows={2}
                value={editingProduct.description || ''}
                onChange={e =>
                  setEditingProduct({ ...editingProduct, description: e.target.value })
                }
                className="w-full p-2.5 rounded-xl bg-[#101830] border border-slate-700 text-white"
              />
            </div>

            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingProduct(null)}
                className="flex-1 py-2.5 rounded-xl bg-slate-800 text-slate-300 font-bold cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="flex-1 py-2.5 rounded-xl bg-[#2563EB] hover:bg-blue-500 text-white font-black cursor-pointer"
              >
                Guardar Produto
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ============================================================ */}
      {/* MODAL: PROPOR PREÇO / INICIAR NEGOCIAÇÃO EM REVENDA P2P */}
      {/* ============================================================ */}
      {proposeListing && (
        <div
          onClick={() => setProposeListing(null)}
          className="fixed inset-0 z-[105] bg-black/85 flex items-center justify-center p-4 overflow-y-auto"
        >
          <form
            onClick={e => e.stopPropagation()}
            onSubmit={e => {
              e.preventDefault();
              const cleanVal = Number(String(proposePrice).replace(/[^\d.]/g, ''));
              if (!Number.isFinite(cleanVal) || cleanVal <= 0) {
                notify('Insere um valor de proposta válido superior a 0 Kz.', 'error');
                return;
              }
              const chosenName =
                proposeBuyerName.trim() || currentUser.name || 'Administrador BABA';
              try {
                const neg = createNegotiation(
                  proposeListing.id,
                  currentUser.id,
                  cleanVal,
                  proposeMessage.trim(),
                  chosenName
                );
                setProposeListing(null);
                setActiveNegId(neg.id);
                setNegCounterOpen(false);
                setNegCounterValue(String(neg.currentProposedPrice));
                setNegChatInput('');
                notify(
                  `Proposta de ${formatKz(cleanVal)} como "${chosenName}" enviada para ${proposeListing.sellerName}!`
                );
                refresh();
              } catch (err: any) {
                notify(err?.message || 'Erro ao enviar proposta.', 'error');
              }
            }}
            className="bg-[#0A1026] border border-blue-500/60 rounded-3xl max-w-md w-full p-5 sm:p-6 space-y-4 text-white shadow-2xl text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Tag className="w-4 h-4 text-amber-400" />
                <div>
                  <h3 className="text-base font-black text-white">Propor Preço ao Revendedor</h3>
                  <p className="text-[10px] text-slate-400">
                    Conversa{' '}
                    {negotiations.filter(
                      n =>
                        n.listingId === proposeListing.id &&
                        n.buyerId === currentUser.id &&
                        !['recusada', 'cancelada', 'concluida'].includes(n.status)
                    ).length + 1}{' '}
                    de 5 disponíveis para este artigo
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setProposeListing(null)}
                className="p-1.5 rounded-xl bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-3 p-3 rounded-2xl bg-[#101830] border border-slate-800">
              <img
                src={proposeListing.imageUrl}
                alt={proposeListing.productName}
                onError={ev => {
                  ev.currentTarget.onerror = null;
                  ev.currentTarget.src =
                    'https://images.unsplash.com/photo-1526738549149-8e07eca6c147?w=800&auto=format&fit=crop&q=80';
                }}
                className="w-14 h-14 rounded-xl object-cover shrink-0 border border-slate-700"
              />
              <div className="min-w-0">
                <div className="text-sm font-black text-white truncate">
                  {proposeListing.productName}
                </div>
                <div className="text-[11px] text-slate-400">
                  Vendedor: <strong className="text-slate-200">{proposeListing.sellerName}</strong>
                </div>
                <div className="text-xs font-bold text-amber-400 tabular-nums">
                  Preço anunciado: {formatKz(proposeListing.listingPrice)}
                </div>
              </div>
            </div>

            {(() => {
              const activeForThis = negotiations.filter(
                n =>
                  n.listingId === proposeListing.id &&
                  n.buyerId === currentUser.id &&
                  !['recusada', 'cancelada', 'concluida'].includes(n.status)
              );
              if (activeForThis.length === 0) return null;
              return (
                <div className="p-2.5 rounded-xl bg-[#112456]/60 border border-blue-500/30 space-y-1.5">
                  <div className="text-[10px] font-black uppercase text-[#38BDF8]">
                    Conversas já ativas neste artigo ({activeForThis.length}/5):
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {activeForThis.map((item, idx) => (
                      <span
                        key={item.id}
                        className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-slate-900/90 border border-slate-700 text-amber-300"
                      >
                        #{idx + 1} {item.buyerName} ({formatKz(item.currentProposedPrice)})
                      </span>
                    ))}
                  </div>
                </div>
              );
            })()}

            <div>
              <label className="block text-slate-300 font-bold mb-1">
                Nome a mostrar para o revendedor (qualquer nome): *
              </label>
              <input
                type="text"
                required
                value={proposeBuyerName}
                onChange={e => setProposeBuyerName(e.target.value)}
                placeholder="Ex: Carlos Mendes, Loja Luanda, Comprador VIP..."
                className="w-full p-2.5 rounded-xl bg-[#101830] border border-slate-700 text-white text-xs font-bold focus:outline-none focus:border-[#38BDF8]"
              />
            </div>

            <div>
              <label className="block text-slate-300 font-bold mb-1">
                Valor da Proposta (Kz): *
              </label>
              <input
                type="number"
                min="1"
                required
                value={proposePrice}
                onChange={e => setProposePrice(e.target.value)}
                placeholder="Ex: 25000"
                className="w-full p-2.5 rounded-xl bg-[#101830] border border-slate-700 text-white text-sm font-black tabular-nums focus:outline-none focus:border-[#38BDF8]"
              />
            </div>

            <div>
              <label className="block text-slate-300 font-bold mb-1">
                Mensagem para o vendedor:
              </label>
              <textarea
                rows={3}
                value={proposeMessage}
                onChange={e => setProposeMessage(e.target.value)}
                placeholder="Escreve uma mensagem para combinar o valor com o vendedor..."
                className="w-full p-2.5 rounded-xl bg-[#101830] border border-slate-700 text-white focus:outline-none focus:border-[#38BDF8]"
              />
            </div>

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setProposeListing(null)}
                className="flex-1 py-2.5 rounded-xl bg-slate-800 text-slate-300 font-bold cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="flex-1 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-neutral-950 font-black cursor-pointer"
              >
                Enviar Proposta
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ============================================================ */}
      {/* MODAL: CONFIRMAR COMPRA DE PRODUTO EM REVENDA */}
      {/* ============================================================ */}
      {buyListingConfirm && (
        <div
          onClick={() => setBuyListingConfirm(null)}
          className="fixed inset-0 z-[106] bg-black/85 flex items-center justify-center p-4"
        >
          <div
            onClick={e => e.stopPropagation()}
            className="bg-[#0A1026] border border-emerald-500/60 rounded-3xl max-w-md w-full p-5 sm:p-6 space-y-4 text-white shadow-2xl text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <ShoppingBag className="w-4 h-4 text-emerald-400" />
                <h3 className="text-base font-black text-white">Confirmar Compra de Revenda</h3>
              </div>
              <button
                type="button"
                onClick={() => setBuyListingConfirm(null)}
                className="p-1.5 rounded-xl bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-3 p-3 rounded-2xl bg-[#101830] border border-slate-800">
              <img
                src={buyListingConfirm.listing.imageUrl}
                alt={buyListingConfirm.listing.productName}
                onError={ev => {
                  ev.currentTarget.onerror = null;
                  ev.currentTarget.src =
                    'https://images.unsplash.com/photo-1526738549149-8e07eca6c147?w=800&auto=format&fit=crop&q=80';
                }}
                className="w-14 h-14 rounded-xl object-cover shrink-0 border border-slate-700"
              />
              <div className="min-w-0 space-y-0.5">
                <div className="text-sm font-black text-white truncate">
                  {buyListingConfirm.listing.productName}
                </div>
                <div className="text-[11px] text-slate-400">
                  Vendedor:{' '}
                  <strong className="text-slate-200">{buyListingConfirm.listing.sellerName}</strong>
                </div>
                <div className="text-sm font-black text-emerald-400 tabular-nums">
                  Total a Pagar: {formatKz(buyListingConfirm.price)}
                </div>
              </div>
            </div>

            <div className="p-3 rounded-2xl bg-[#112456]/70 border border-blue-500/35 space-y-1 text-[11px] text-slate-200">
              <div>
                Saldo atual Carteira ADM:{' '}
                <strong className="text-[#38BDF8] tabular-nums">
                  {formatKz(adminWallet.availableBalance)}
                </strong>
              </div>
              {adminWallet.availableBalance < buyListingConfirm.price && (
                <p className="text-amber-300">
                  Como Administrador, o valor em falta será automaticamente dotado na Carteira ADM e creditado de imediato ao vendedor.
                </p>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setBuyListingConfirm(null)}
                className="flex-1 py-2.5 rounded-xl bg-slate-800 text-slate-300 font-bold cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  try {
                    purchaseResaleListing(
                      buyListingConfirm.listing.id,
                      currentUser.id,
                      buyListingConfirm.price
                    );
                    notify(
                      `Compra de "${buyListingConfirm.listing.productName}" concluída! Vendedor pago e artigo transferido.`
                    );
                    setBuyListingConfirm(null);
                    setActiveNegId(null);
                    refresh();
                  } catch (err: any) {
                    notify(err?.message || 'Erro ao concluir compra.', 'error');
                  }
                }}
                className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black cursor-pointer"
              >
                Confirmar Compra
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================ */}
      {/* MODAL: CHAT & MESA DE NEGOCIAÇÃO DO ADMINISTRADOR */}
      {/* ============================================================ */}
      {activeNeg && (() => {
        const isAdminBuyer = activeNeg.buyerId === currentUser.id;
        const isClosed = ['concluida', 'cancelada', 'recusada'].includes(activeNeg.status);
        const awaitingAdm = activeNeg.status === 'aguardando_adm';
        const targetListing = listings.find(l => l.id === activeNeg.listingId);

        return (
          <div
            onClick={() => setActiveNegId(null)}
            className="fixed inset-0 z-[105] bg-black/85 flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
          >
            <div
              onClick={e => e.stopPropagation()}
              className="bg-[#0A1026] border border-blue-500/60 rounded-3xl max-w-2xl w-full overflow-hidden shadow-2xl flex flex-col max-h-[90vh] text-white"
            >
              {/* Header */}
              <div className="p-4 bg-[#112456] border-b border-slate-800 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <img
                    src={activeNeg.productImage}
                    alt={activeNeg.productName}
                    onError={ev => {
                      ev.currentTarget.onerror = null;
                      ev.currentTarget.src =
                        'https://images.unsplash.com/photo-1526738549149-8e07eca6c147?w=800&auto=format&fit=crop&q=80';
                    }}
                    className="w-11 h-11 rounded-xl object-cover border border-slate-700 shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="text-[10px] font-black uppercase tracking-wider text-amber-400">
                      Mesa de Negociação P2P · Admin
                    </div>
                    <h3 className="text-sm font-black text-white truncate">
                      {activeNeg.productName}
                    </h3>
                    <div className="text-[11px] text-slate-300 truncate">
                      Comprador: <strong>{activeNeg.buyerName}</strong> · Vendedor:{' '}
                      <strong>{activeNeg.sellerName}</strong>
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {targetListing &&
                    targetListing.status === 'ativo' &&
                    targetListing.sellerId !== currentUser.id &&
                    (() => {
                      const openCount = negotiations.filter(
                        x =>
                          x.listingId === targetListing.id &&
                          x.buyerId === currentUser.id &&
                          !['recusada', 'cancelada', 'concluida'].includes(x.status)
                      ).length;
                      if (openCount >= 5) return null;
                      return (
                        <button
                          type="button"
                          onClick={() => {
                            setActiveNegId(null);
                            setProposeListing(targetListing);
                            setProposeBuyerName('');
                            setProposePrice(String(Math.round(targetListing.listingPrice * 0.9)));
                            setProposeMessage(
                              `Olá ${targetListing.sellerName}, tenho interesse em adquirir "${targetListing.productName}" pelo valor proposto.`
                            );
                          }}
                          className="px-2.5 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-neutral-950 text-[11px] font-black flex items-center gap-1 cursor-pointer"
                        >
                          <Tag className="w-3 h-3" />
                          <span>+ Nova Proposta ({openCount}/5)</span>
                        </button>
                      );
                    })()}
                  <button
                    type="button"
                    onClick={() => setActiveNegId(null)}
                    className="p-1.5 rounded-xl bg-slate-800 text-slate-300 hover:text-white cursor-pointer shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Price & Status Summary */}
              <div className="p-3 sm:px-5 bg-[#101830] border-b border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div>
                  <span className="text-[10px] uppercase text-slate-400 font-bold block">
                    Preço Anunciado
                  </span>
                  <span className="text-slate-300 line-through font-bold tabular-nums">
                    {formatKz(activeNeg.listedPrice)}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase text-amber-400 font-bold block">
                    Proposta Atual
                  </span>
                  <span className="text-base font-black text-amber-400 tabular-nums">
                    {formatKz(activeNeg.currentProposedPrice)}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase text-slate-400 font-bold block">
                    Estado
                  </span>
                  <span className="px-2.5 py-0.5 rounded-lg bg-slate-800 text-[#38BDF8] font-black uppercase text-[10px]">
                    {activeNeg.status}
                  </span>
                </div>
              </div>

              {/* Accepted Banner */}
              {activeNeg.status === 'aceite' && isAdminBuyer && (
                <div className="p-3 bg-emerald-950/80 border-b border-emerald-500/40 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-emerald-200 font-bold">
                    Acordo fechado por {formatKz(activeNeg.currentProposedPrice)}! Podes concluir a compra agora.
                  </span>
                  {targetListing && (
                    <button
                      type="button"
                      onClick={() =>
                        setBuyListingConfirm({
                          listing: targetListing,
                          price: activeNeg.currentProposedPrice,
                          negotiationId: activeNeg.id
                        })
                      }
                      className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black cursor-pointer"
                    >
                      Comprar por {formatKz(activeNeg.currentProposedPrice)}
                    </button>
                  )}
                </div>
              )}

              {/* Messages */}
              <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-[#070B19] min-h-[220px]">
                {(activeNeg.messages || []).length === 0 ? (
                  <div className="text-center text-xs text-slate-500 py-8">
                    Nenhuma mensagem ainda nesta negociação.
                  </div>
                ) : (
                  (activeNeg.messages || []).map(msg => {
                    const isMine = msg.senderId === currentUser.id;
                    return (
                      <div
                        key={msg.id}
                        className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                      >
                        <span className="text-[10px] text-slate-400 mb-0.5 px-1">
                          {isMine
                            ? `Tu (${isAdminBuyer ? activeNeg.buyerName : 'Admin'})`
                            : msg.senderName}{' '}
                          ·{' '}
                          {new Date(msg.timestamp).toLocaleTimeString('pt-AO', {
                            hour: '2-digit',
                            minute: '2-digit'
                          })}
                        </span>
                        <div
                          className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                            isMine
                              ? 'bg-[#2563EB] text-white rounded-tr-xs'
                              : 'bg-[#101830] text-slate-100 border border-slate-700 rounded-tl-xs'
                          }`}
                        >
                          {msg.text}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Counter-offer inline box for Admin Buyer */}
              {negCounterOpen && isAdminBuyer && !isClosed && (
                <div className="p-3 bg-[#112456] border-t border-blue-500/40 flex flex-wrap items-end gap-2 text-xs">
                  <div className="flex-1 min-w-[160px]">
                    <label className="block text-[10px] font-bold text-[#38BDF8] mb-1">
                      Novo valor da tua proposta (Kz):
                    </label>
                    <input
                      type="number"
                      min="1"
                      value={negCounterValue}
                      onChange={e => setNegCounterValue(e.target.value)}
                      className="w-full p-2 rounded-xl bg-[#0A1026] border border-slate-700 text-white font-black tabular-nums focus:outline-none focus:border-[#38BDF8]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const val = Number(negCounterValue);
                      if (!Number.isFinite(val) || val <= 0) {
                        notify('Insere um valor válido superior a zero.', 'error');
                        return;
                      }
                      try {
                        respondBuyerNegotiation(activeNeg.id, 'contraproposta', val);
                        setNegCounterOpen(false);
                        notify(`Nova proposta de ${formatKz(val)} enviada ao vendedor!`);
                        refresh();
                      } catch (err: any) {
                        notify(err?.message || 'Erro ao enviar contraproposta.', 'error');
                      }
                    }}
                    className="px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-neutral-950 font-black cursor-pointer"
                  >
                    Enviar Valor
                  </button>
                  <button
                    type="button"
                    onClick={() => setNegCounterOpen(false)}
                    className="px-3 py-2 rounded-xl bg-slate-800 text-slate-300 font-bold cursor-pointer"
                  >
                    Cancelar
                  </button>
                </div>
              )}

              {/* Action Bar for Admin Buyer */}
              {isAdminBuyer && !isClosed && !awaitingAdm && (
                <div className="p-3 bg-[#101830] border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                  {activeNeg.lastOfferBy === 'seller' ? (
                    <>
                      <span className="text-amber-300 font-bold">
                        Vendedor propôs {formatKz(activeNeg.currentProposedPrice)}:
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            try {
                              respondBuyerNegotiation(activeNeg.id, 'aceitar');
                              notify('Valor aceite! Podes concluir a compra.');
                              refresh();
                            } catch (err: any) {
                              notify(err?.message || 'Erro ao aceitar valor.', 'error');
                            }
                          }}
                          className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black cursor-pointer"
                        >
                          Aceitar Valor
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setNegCounterValue(String(activeNeg.currentProposedPrice));
                            setNegCounterOpen(true);
                          }}
                          className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-[#38BDF8] font-bold cursor-pointer"
                        >
                          Nova Proposta
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            try {
                              respondBuyerNegotiation(activeNeg.id, 'recusar');
                              notify('Negociação cancelada.');
                              refresh();
                            } catch (err: any) {
                              notify(err?.message || 'Erro ao cancelar.', 'error');
                            }
                          }}
                          className="px-3 py-1.5 rounded-xl bg-red-600/80 hover:bg-red-600 text-white font-bold cursor-pointer"
                        >
                          Desistir
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <span className="text-slate-400">
                        Podes ajustar o valor da proposta ou conversar com o vendedor:
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setNegCounterValue(String(activeNeg.currentProposedPrice));
                            setNegCounterOpen(true);
                          }}
                          className="px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-neutral-950 font-black cursor-pointer"
                        >
                          Propor Novo Preço
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            try {
                              respondBuyerNegotiation(activeNeg.id, 'recusar');
                              notify('Negociação cancelada.');
                              refresh();
                            } catch (err: any) {
                              notify(err?.message || 'Erro ao cancelar.', 'error');
                            }
                          }}
                          className="px-3 py-1.5 rounded-xl bg-red-600/80 hover:bg-red-600 text-white font-bold cursor-pointer"
                        >
                          Desistir
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* Moderation Bar if awaitingAdm */}
              {awaitingAdm && (
                <div className="p-3 bg-purple-950/60 border-t border-purple-500/40 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-purple-200 font-bold">
                    Proposta a aguardar aprovação administrativa:
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busyActionId === activeNeg.id}
                      onClick={async () => {
                        setBusyActionId(activeNeg.id);
                        try {
                          await approveNegotiationProposalAsync(activeNeg.id);
                          notify('Proposta aprovada!');
                          refresh();
                        } catch (err: any) {
                          notify(err?.message || 'Erro ao aprovar.', 'error');
                        } finally {
                          setBusyActionId(null);
                        }
                      }}
                      className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black cursor-pointer"
                    >
                      Aprovar Proposta
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        openRejectPrompt(
                          `Recusar proposta de ${activeNeg.buyerName}`,
                          'Motivo...',
                          async reason => {
                            await rejectNegotiationProposalAsync(activeNeg.id, reason);
                            notify('Proposta recusada.');
                            refresh();
                          }
                        )
                      }
                      className="px-3 py-1.5 rounded-xl bg-red-600 text-white font-bold cursor-pointer"
                    >
                      Recusar
                    </button>
                  </div>
                </div>
              )}

              {/* Chat Input */}
              {!isClosed && (
                <form
                  onSubmit={e => {
                    e.preventDefault();
                    if (!negChatInput.trim()) return;
                    try {
                      sendNegotiationMessage(
                        activeNeg.id,
                        currentUser.id,
                        isAdminBuyer
                          ? activeNeg.buyerName
                          : currentUser.name || 'Administrador BABA',
                        negChatInput.trim()
                      );
                      setNegChatInput('');
                      refresh();
                    } catch (err: any) {
                      notify(err?.message || 'Erro ao enviar mensagem.', 'error');
                    }
                  }}
                  className="p-3 bg-[#0A1026] border-t border-slate-800 flex items-center gap-2"
                >
                  <input
                    type="text"
                    value={negChatInput}
                    onChange={e => setNegChatInput(e.target.value)}
                    placeholder="Escreve uma mensagem para o vendedor..."
                    className="flex-1 px-3 py-2 rounded-xl bg-[#101830] border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#38BDF8]"
                  />
                  <button
                    type="submit"
                    disabled={!negChatInput.trim()}
                    className="px-3.5 py-2 rounded-xl bg-[#2563EB] hover:bg-blue-500 disabled:opacity-40 text-white text-xs font-black flex items-center gap-1 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Enviar</span>
                  </button>
                </form>
              )}
            </div>
          </div>
        );
      })()}
    </div>
  );
};
