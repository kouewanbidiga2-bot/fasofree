/**
 * Copyright (c) 2026 BIDIGA Imrane - Koliwa. All rights reserved.
 * Proprietary and confidential. Unauthorized copying, modification or use is strictly prohibited.
 */

import React, { useState, useEffect } from 'react';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import {
  User,
  Mail,
  Phone,
  Lock,
  ArrowLeft,
  Store,
  Bike,
  Truck,
  MapPin,
  Upload,
  CheckCircle2,
  Home,
  Car,
  CreditCard,
  LogIn,
} from 'lucide-react';
import { api } from '../services/api';
import { KoliwaWordmark } from '../components/KoliwaLogo';
import DeliveryGlyph from '../components/DeliveryGlyph';
import useAuthStore from '../store/authStore';

const ACCENT = 'var(--kw-cta)';

const BUSINESS_CATEGORIES = [
  { value: 'RESTAURANT', label: 'Restaurant' },
  { value: 'SUPERMARKET', label: 'Supermarché / Épicerie' },
  { value: 'PHARMACY', label: 'Pharmacie' },
  { value: 'RETAIL', label: 'Boutique / Retail' },
  { value: 'BAKERY', label: 'Boulangerie' },
  { value: 'SERVICES', label: 'Services' },
];

const VEHICLE_TYPES = [
  { value: 'MOTORCYCLE', label: 'Moto' },
  { value: 'CAR', label: 'Voiture' },
  { value: 'BICYCLE', label: 'Vélo' },
];

const VEHICLE_CATEGORIES = [
  { value: 'BERLINE', label: 'Berline' },
  { value: 'SUV', label: 'SUV' },
  { value: 'PREMIUM', label: 'Premium' },
];

const TABS = [
  { id: 'client', label: 'Client', icon: User, hint: 'Demander et suivre une livraison' },
  { id: 'merchant', label: 'Partenaire', icon: Store, hint: 'Confier mes livraisons à Koliwa' },
  { id: 'driver', label: 'Livreur', icon: Bike, hint: 'Livrer et gagner de l’argent' },
  // 📦 Entreprise de livraison : candidature soumise à l'admin, qui crée
  // l'agence dans « Agences Livraison » après validation du dossier.
  { id: 'agency', label: 'Livraison', icon: Truck, hint: 'Proposer mes services de livraison' },
];

const KYC_FILE_TYPES = { identityCard: 'image/*,.pdf', driverLicense: 'image/*,.pdf', vehicleRegistration: 'image/*,.pdf' };

const KYC_LABELS = {
  identityCard: 'Pièce d’identité (CNI / Passeport)',
  driverLicense: 'Permis de conduire',
  vehicleRegistration: 'Carte grise / Assur. véhicule',
};

const emptyFiles = { identityCard: null, driverLicense: null, vehicleRegistration: null, companyRegistration: null };

const Register = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { loginWithToken, user, isAuthenticated } = useAuthStore();

  // Mode "Espace Pro" : un client connecté candidat directement comme
  // marchand ou livreur (l'onglet Client n'a pas de sens ici — il a déjà
  // un compte). Les 3 choix restent disponibles à l'inscription publique.
  const isClientLogged =
    isAuthenticated && String(user?.role || '').toUpperCase() === 'CLIENT';
  const proMode =
    isClientLogged || new URLSearchParams(location.search).get('pro') === '1';

  const visibleTabs = proMode ? TABS.filter((t) => t.id !== 'client') : TABS;

  const [activeTab, setActiveTab] = useState(proMode ? 'merchant' : 'client');
  const [formData, setFormData] = useState({
    fullName: '',
    email: '',
    phone: '',
    password: '',
    confirmPassword: '',
    referralCode: '',
    businessName: '',
    agencyName: '',
    agencyAddress: '',
    agencyCommissionPct: '10',
    businessAddress: '',
    businessCategory: 'RESTAURANT',
    latitude: '',
    longitude: '',
    vehicleType: 'MOTORCYCLE',
    vehicleCategory: 'BERLINE',
    hasAirConditioning: false,
    driverLicenseNumber: '',
    preferredNotificationChannel: 'EMAIL',
  });
  // 🔗 Code affilié marchand : posé par la redirection `/r/CODE` (cookie
  // `aff_code` 30 j) OU présent dans l'URL (`?ref=CODE`). On le lit une fois
  // au montage et on l'envoie à l'inscription pour rattacher le client au
  // commerce qui l'a envoyé.
  const [affiliateCode] = useState(() => {
    if (typeof document === 'undefined') return '';
    // Le cookie est en SameSite=Lax → lisible en JS (httpOnly: false
    // côté API, cf. affiliate-redirect.controller.ts).
    const cookie = document.cookie
      .split('; ')
      .find((c) => c.startsWith('aff_code='));
    const fromCookie = cookie ? decodeURIComponent(cookie.split('=')[1]) : '';
    const fromQuery = new URLSearchParams(window.location.search).get('ref');
    const code = (fromCookie || fromQuery || '').trim().toUpperCase();
    // Garde-fou : on n'envoie que le format produit par le backend.
    return /^FF-[0-9A-F]{6}$/.test(code) ? code : '';
  });

  const [files, setFiles] = useState(emptyFiles);
  const [errors, setErrors] = useState({});
  const [loading, setLoading] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [pinHint, setPinHint] = useState(false);
  const [locating, setLocating] = useState(false);
  const [success, setSuccess] = useState(null);

  // ⚖️ PACK LÉGAL : case à cocher obligatoire + versions courantes des
  // documents (servies par le backend — la DB est la source de vérité).
  const [acceptedLegal, setAcceptedLegal] = useState(false);
  const [legalVersions, setLegalVersions] = useState({});
  const [legalLoading, setLegalLoading] = useState(true);

  // Récupère la version actuelle de FR-CGU-001 et FR-PRIV-002 pour envoyer
  // l'acceptation avec la bonne version. Repli sur la version connue du pack
  // si le backend est injoignable au chargement (le register échouera sinon
  // avec un message clair du backend).
  useEffect(() => {
    let cancelled = false;
    const loadVersions = async () => {
      try {
        const docs = await api.getLegalDocuments();
        const versions = {};
        for (const code of ['FR-CGU-001', 'FR-PRIV-002']) {
          const doc = Array.isArray(docs) && docs.find((d) => d.docCode === code);
          // Pas de version codée en dur : une ancienne version ferait échouer
          // l'inscription (« Le document a évolué »).
          if (doc?.version) versions[code] = doc.version;
        }
        if (!cancelled) setLegalVersions(versions);
      } catch {
        if (!cancelled) setLegalVersions({});
      } finally {
        if (!cancelled) setLegalLoading(false);
      }
    };
    loadVersions();
    return () => {
      cancelled = true;
    };
  }, []);

  // Liste {docCode, docVersion} des documents obligatoires acceptés.
  const buildAcceptedDocs = () =>
    ['FR-CGU-001', 'FR-PRIV-002']
      .map((docCode) => ({ docCode, docVersion: legalVersions[docCode] }))
      .filter((d) => Boolean(d.docVersion));

  const set = (field, value) => setFormData((d) => ({ ...d, [field]: value }));

  const validateCommon = (minPassword) => {
    const newErrors = {};
    if (!formData.fullName.trim()) newErrors.fullName = 'Le nom complet est requis';
    if (!formData.email.trim()) {
      newErrors.email = 'L’email est requis';
    } else if (!/\S+@\S+\.\S+/.test(formData.email)) {
      newErrors.email = 'Email invalide';
    }
    if (!formData.phone.trim()) {
      newErrors.phone = 'Le numéro de téléphone est requis';
    } else if (!/^\+?[0-9\s]{10,}$/.test(formData.phone)) {
      newErrors.phone = 'Numéro de téléphone invalide';
    }
    if (!formData.password) {
      newErrors.password = 'Le mot de passe est requis';
    } else if (formData.password.length < minPassword) {
      newErrors.password = `Le mot de passe doit contenir au moins ${minPassword} caractères`;
    }
    if (formData.password !== formData.confirmPassword) {
      newErrors.confirmPassword = 'Les mots de passe ne correspondent pas';
    }
    return newErrors;
  };

  const validateForm = () => {
    const newErrors = validateCommon(8);

    // ⚖️ PACK LÉGAL : accepter CGU + confidentialité est obligatoire pour
    // créer un compte (client comme marchand/livreur).
    if (!acceptedLegal) {
      newErrors.legal =
        'Vous devez accepter les Conditions Générales d’Utilisation et la Politique de Confidentialité';
    } else if (!legalLoading && buildAcceptedDocs().length < 2) {
      // Les versions à jour n'ont pas pu être lues : mieux vaut bloquer que
      // d'envoyer une version obsolète et faire échouer l'inscription.
      newErrors.legal =
        'Impossible de lire la version des documents légaux. Rechargez la page puis réessayez.';
    }

    if (activeTab === 'client') {
      setErrors(newErrors);
      return Object.keys(newErrors).length === 0;
    }

    if (activeTab === 'merchant') {
      if (!formData.businessName.trim()) newErrors.businessName = 'Le nom du commerce est requis';
      if (!formData.businessAddress.trim()) newErrors.businessAddress = 'L’adresse du commerce est requise';
    }
    // 📦 Entreprise de livraison : raison sociale + siège obligatoires
    // (le backend rejette la candidature sans ces deux champs).
    if (activeTab === 'agency') {
      if (!formData.agencyName.trim()) newErrors.agencyName = 'La raison sociale est requise';
      if (!formData.agencyAddress.trim()) newErrors.agencyAddress = 'L’adresse du siège est requise';
      const pct = Number(formData.agencyCommissionPct);
      if (formData.agencyCommissionPct !== '' && (!Number.isFinite(pct) || pct < 0 || pct > 100)) {
        newErrors.agencyCommissionPct = 'La commission doit être entre 0 et 100 %';
      }
    }
    if (activeTab === 'driver' && !formData.vehicleType) {
      newErrors.vehicleType = 'Choisissez votre type de véhicule';
    }
    // Pièces obligatoires : l'administration ne peut approuver la candidature
    // sans elles, une demande incomplète ne serait donc jamais activable.
    if (!files.identityCard) {
      newErrors.identityCard = 'La pièce d’identité (CNI / passeport) est obligatoire';
    }
    if (activeTab === 'agency' && !files.companyRegistration) {
      newErrors.companyRegistration = 'Le justificatif d’immatriculation est obligatoire';
    }
    if (activeTab === 'driver' && !files.driverLicense) {
      newErrors.driverLicense = 'Le permis de conduire est obligatoire';
    }
    if (activeTab === 'driver' && formData.vehicleType !== 'BICYCLE' && !files.vehicleRegistration) {
      newErrors.vehicleRegistration = 'La carte grise du véhicule est obligatoire';
    }
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const detectLocation = () => {
    if (!navigator.geolocation) {
      setErrors((e) => ({ ...e, location: 'Géolocalisation indisponible sur ce navigateur' }));
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        set('latitude', String(pos.coords.latitude.toFixed(6)));
        set('longitude', String(pos.coords.longitude.toFixed(6)));
        setErrors((e) => ({ ...e, location: '' }));
        setLocating(false);
      },
      () => {
        setErrors((e) => ({ ...e, location: 'Position indisponible, saisissez les coordonnées manuellement' }));
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  const handleClientRegister = async () => {
    const response = await api.register({
      fullName: formData.fullName,
      phone: formData.phone,
      email: formData.email,
      password: formData.password,
      referralCode: formData.referralCode || undefined,
      affiliateCode: affiliateCode || undefined,
      preferredNotificationChannel: formData.preferredNotificationChannel,
      // ⚖️ PACK LÉGAL : CGU + confidentialité acceptées (versions courantes)
      acceptedDocs: buildAcceptedDocs(),
    });

    if (response.access_token) {
      const user = response.user || {};
      const nameParts = (user.fullName || '').split(' ');
      loginWithToken(response.access_token, {
        id: user.id,
        email: user.email,
        phone: user.phone,
        firstName: nameParts[0] || '',
        lastName: nameParts.slice(1).join(' ') || '',
        role: user.role,
        isPremium: !!user.isPremium,
        isEmailVerified: !!user.isEmailVerified,
        isPhoneVerified: !!user.isPhoneVerified,
      });
      navigate('/verify-account', { replace: true, state: { email: user.email } });
    }
  };

  const handleApply = async () => {
    const fd = new FormData();
    fd.append('fullName', formData.fullName);
    fd.append('email', formData.email);
    fd.append('phone', formData.phone);
    fd.append('password', formData.password);
    fd.append('role', activeTab === 'merchant' ? 'MERCHANT' : activeTab === 'agency' ? 'AGENCY' : 'DRIVER');
    fd.append('preferredNotificationChannel', formData.preferredNotificationChannel);
    // ⚖️ PACK LÉGAL : acceptations CGU + confidentialité (JSON stringifié).
    fd.append('acceptedDocsJson', JSON.stringify(buildAcceptedDocs()));
    if (formData.referralCode) fd.append('referralCode', formData.referralCode);

    if (activeTab === 'agency') {
      // 📦 Candidature entreprise de livraison : raison sociale + siège requis.
      fd.append('agencyName', formData.agencyName);
      fd.append('agencyAddress', formData.agencyAddress);
      if (formData.agencyCommissionPct) {
        fd.append('agencyCommissionPct', String(formData.agencyCommissionPct));
      }
      if (formData.latitude && formData.longitude) {
        fd.append('latitude', formData.latitude);
        fd.append('longitude', formData.longitude);
      }
      if (files.identityCard) fd.append('identityCard', files.identityCard);
      fd.append('companyRegistration', files.companyRegistration);
    } else if (activeTab === 'merchant') {
      fd.append('businessName', formData.businessName);
      fd.append('businessAddress', formData.businessAddress);
      fd.append('businessCategory', formData.businessCategory);
      if (formData.latitude && formData.longitude) {
        fd.append('latitude', formData.latitude);
        fd.append('longitude', formData.longitude);
      }
      if (files.identityCard) fd.append('identityCard', files.identityCard);
      if (files.vehicleRegistration) fd.append('vehicleRegistration', files.vehicleRegistration);
    } else {
      fd.append('vehicleType', formData.vehicleType);
      if (formData.vehicleType === 'CAR') {
        fd.append('vehicleCategory', formData.vehicleCategory);
        fd.append('hasAirConditioning', String(formData.hasAirConditioning));
      }
      if (formData.driverLicenseNumber) fd.append('driverLicenseNumber', formData.driverLicenseNumber);
      if (files.identityCard) fd.append('identityCard', files.identityCard);
      if (files.driverLicense) fd.append('driverLicense', files.driverLicense);
      if (files.vehicleRegistration) fd.append('vehicleRegistration', files.vehicleRegistration);
    }

    const response = await api.apply(fd);
    const roleLabel = { merchant: 'Marchand', agency: 'Entreprise de livraison' }[activeTab] || 'Livreur';
    setSuccess({ role: roleLabel, applicationId: response.applicationId });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitError('');
    setPinHint(false);
    const valid = validateForm();
    if (!valid) return;

    setLoading(true);
    try {
      if (activeTab === 'client') {
        await handleClientRegister();
      } else {
        await handleApply();
      }
    } catch (err) {
      setSubmitError(err.message || 'Une erreur est survenue. Veuillez réessayer.');
      // Compte marchand/livreur déjà existant avec cet email → proposer la
      // connexion par code PIN au lieu d'une nouvelle candidature.
      if (err.message?.includes('code PIN')) setPinHint(true);
    } finally {
      setLoading(false);
    }
  };

  const inputClass = (field) =>
    `w-full pl-12 pr-4 py-3 bg-background-secondary border-0 text-sm text-text-primary placeholder:text-text-secondary focus:outline-none transition-colors ${
      errors[field] ? 'ring-2 ring-red-500' : ''
    }`;

  const plainInputClass = (field) =>
    `w-full px-4 py-3 bg-background-secondary border-0 text-sm text-text-primary placeholder:text-text-secondary focus:outline-none transition-colors ${
      errors[field] ? 'ring-2 ring-red-500' : ''
    }`;

  const selectClass = (field) =>
    `w-full px-4 py-3 bg-background-secondary border-0 text-sm text-text-primary focus:outline-none transition-colors ${
      errors[field] ? 'ring-2 ring-red-500' : ''
    }`;

  // ─── Écran de succès (candidature envoyée) ─────────────────────────────
  if (success) {
    return (
      <div className="app-page flex flex-col items-center justify-center px-4">
        <div className="max-w-md w-full text-center">
          <div className="w-20 h-20 rounded-full bg-success/10 flex items-center justify-center mx-auto mb-6 animate-scale-in">
            <CheckCircle2 size={44} className="text-success" strokeWidth={1.5} />
          </div>
          <h1 className="text-2xl font-display font-bold text-text-primary mb-3">
            Candidature envoyée !
          </h1>
          <p className="text-text-secondary text-sm leading-relaxed mb-6">
            Merci pour votre confiance. Notre équipe examine votre dossier de{' '}
            <span className="font-medium text-text-primary">{success.role}</span>. Une fois validé,
            vous recevrez vos identifiants de connexion par SMS.
          </p>
          <div className="bg-background-secondary rounded-lg px-4 py-3 mb-6 text-xs text-text-secondary">
            Référence de dossier : <span className="font-mono font-medium text-text-primary">{success.applicationId.slice(0, 8).toUpperCase()}</span>
          </div>
          <button
            onClick={() => navigate('/')}
            className="inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-medium text-white rounded-lg transition-colors"
            style={{ backgroundColor: ACCENT }}
          >
            <Home size={16} strokeWidth={1.5} />
            Retour à l’accueil
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="app-page register-page">
      {/* Header */}
      <header className="app-header register-header sticky top-0 z-40 border-b border-border-light">
        <div className="register-header-inner flex items-center justify-between gap-2 px-4 py-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => navigate(-1)}
              className="tracking-home-link"
              aria-label="Retour"
            >
              <ArrowLeft size={18} className="text-text-primary" strokeWidth={1.5} />
            </button>
            <h1 className="text-lg font-display font-bold text-text-primary">Créer un compte</h1>
          </div>
          <button
            type="button"
            className="client-tool"
            aria-label="Aide Koliwa"
            onClick={() => window.dispatchEvent(new Event('koliwa:open-assistant'))}
          >
            <DeliveryGlyph kind="help" />
          </button>
        </div>
      </header>

      <div className="register-container">
        <div className="register-layout">
        <div className="register-intro">
          <h2 className="register-display-title text-3xl font-extrabold">
            {proMode ? (
              <><span className="register-title-script">Votre</span><span className="register-title-brand">Espace Pro</span></>
            ) : (
              <><span className="register-title-script">Rejoignez</span><KoliwaWordmark className="register-title-brand" /></>
            )}
          </h2>
        </div>

        <div className="register-workspace">
        {/* Tabs */}
        <div className={`register-tabs grid gap-2 mb-6 ${proMode ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-4'}`} role="group" aria-label="Type de compte">
          {visibleTabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setActiveTab(tab.id);
                  setErrors({});
                  setSubmitError('');
                }}
                className={`register-tab rounded-[18px] border p-4 text-left transition-all ${
                  active
                    ? 'border-2 shadow-subtle'
                    : 'border-border-light hover:border-border-medium'
                }`}
              >
                <Icon
                  size={22}
                  className="mb-2"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                <p className="text-sm font-semibold text-text-primary">{tab.label}</p>
                <p className="text-[11px] text-text-secondary mt-0.5">{tab.hint}</p>
              </button>
            );
          })}
        </div>

        <div className="register-form-card app-panel rounded-[24px] p-5 sm:p-7">
        <form onSubmit={handleSubmit}>
          {/* ─── Champs communs ─── */}
          <div>
            <label htmlFor="register-fullName" className="block text-xs mb-2">Nom complet</label>
            <div className="relative">
              <User size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-text-secondary" strokeWidth={1.5} />
              <input
                type="text"
                placeholder="Votre nom complet"
                id="register-fullName"
                autoComplete="name"
                value={formData.fullName}
                onChange={(e) => set('fullName', e.target.value)}
                className={inputClass('fullName')}
              />
            </div>
            {errors.fullName && <p className="text-xs text-red-500 mt-1">{errors.fullName}</p>}
          </div>

          <div>
            <label htmlFor="register-email" className="block text-xs mb-2">Email</label>
            <div className="relative">
              <Mail size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-text-secondary" strokeWidth={1.5} />
              <input
                type="email"
                placeholder="votre@email.com"
                id="register-email"
                autoComplete="email"
                value={formData.email}
                onChange={(e) => set('email', e.target.value)}
                className={inputClass('email')}
              />
            </div>
            {errors.email && <p className="text-xs text-red-500 mt-1">{errors.email}</p>}
          </div>

          <div>
            <label htmlFor="register-phone" className="block text-xs mb-2">Numéro de téléphone</label>
            <div className="relative">
              <Phone size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-text-secondary" strokeWidth={1.5} />
              <input
                type="tel"
                placeholder="+226 XX XX XX XX"
                id="register-phone"
                autoComplete="tel"
                value={formData.phone}
                onChange={(e) => set('phone', e.target.value)}
                className={inputClass('phone')}
              />
            </div>
            {errors.phone && <p className="text-xs text-red-500 mt-1">{errors.phone}</p>}
          </div>

          <div>
            <label htmlFor="register-notifications" className="block text-xs mb-2">Comment souhaitez-vous être notifié ?</label>
            <select
              id="register-notifications"
              value={formData.preferredNotificationChannel}
              onChange={(e) => set('preferredNotificationChannel', e.target.value)}
              className="w-full px-4 py-3 bg-background-secondary border-0 text-sm text-text-primary focus:outline-none transition-colors"
            >
              <option value="EMAIL">Email</option>
              <option value="WHATSAPP">WhatsApp</option>
              <option value="SMS">SMS</option>
            </select>
          </div>

          {/* ─── Champs spécifiques ─── */}
          {activeTab === 'agency' && (
            <>
              <div className="rounded-lg border border-border-light p-4 space-y-4">
                <div className="flex items-center gap-2">
                  <Truck size={16} className="text-text-secondary" strokeWidth={1.5} />
                  <p className="text-xs font-semibold text-text-primary uppercase tracking-wide">
                    Votre entreprise de livraison
                  </p>
                </div>
                <p className="text-xs text-text-secondary">
                  Votre demande est examinée par l’administration. Après validation, votre
                  entreprise apparaît dans le réseau de livraison Koliwa.
                </p>
                <div>
                  <label className="block text-xs text-text-secondary mb-2">Raison sociale</label>
                  <input
                    type="text"
                    placeholder="Ex : Koliwa Logistics SARL"
                    value={formData.agencyName}
                    onChange={(e) => set('agencyName', e.target.value)}
                    className={plainInputClass('agencyName')}
                  />
                  {errors.agencyName && <p className="text-xs text-red-500 mt-1">{errors.agencyName}</p>}
                </div>
                <div>
                  <label className="block text-xs text-text-secondary mb-2">Adresse du siège</label>
                  <input
                    type="text"
                    placeholder="Quartier, avenue, repère…"
                    value={formData.agencyAddress}
                    onChange={(e) => set('agencyAddress', e.target.value)}
                    className={plainInputClass('agencyAddress')}
                  />
                  {errors.agencyAddress && <p className="text-xs text-red-500 mt-1">{errors.agencyAddress}</p>}
                </div>
                <div>
                  <label className="block text-xs text-text-secondary mb-2">
                    Commission souhaitée <span className="text-text-muted">(%, sur les livraisons)</span>
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="1"
                    value={formData.agencyCommissionPct}
                    onChange={(e) => set('agencyCommissionPct', e.target.value)}
                    className={plainInputClass('agencyCommissionPct')}
                  />
                  {errors.agencyCommissionPct && (
                    <p className="text-xs text-red-500 mt-1">{errors.agencyCommissionPct}</p>
                  )}
                </div>
              </div>
            </>
          )}

          {activeTab === 'merchant' && (
            <>
              <div className="rounded-lg border border-border-light p-4 space-y-4">
                <div className="flex items-center gap-2">
                  <Store size={16} className="text-text-secondary" strokeWidth={1.5} />
                  <p className="text-xs font-semibold text-text-primary uppercase tracking-wide">Votre commerce</p>
                </div>
                <div>
                  <label className="block text-xs text-text-secondary mb-2">Nom du commerce</label>
                  <input
                    type="text"
                    placeholder="Ex : Boutique Le Terroir"
                    value={formData.businessName}
                    onChange={(e) => set('businessName', e.target.value)}
                    className={plainInputClass('businessName')}
                  />
                  {errors.businessName && <p className="text-xs text-red-500 mt-1">{errors.businessName}</p>}
                </div>
                <div>
                  <label className="block text-xs text-text-secondary mb-2">Adresse du commerce</label>
                  <input
                    type="text"
                    placeholder="Quartier, avenue, repère…"
                    value={formData.businessAddress}
                    onChange={(e) => set('businessAddress', e.target.value)}
                    className={plainInputClass('businessAddress')}
                  />
                  {errors.businessAddress && <p className="text-xs text-red-500 mt-1">{errors.businessAddress}</p>}
                </div>
                <div>
                  <label className="block text-xs text-text-secondary mb-2">Catégorie</label>
                  <select
                    value={formData.businessCategory}
                    onChange={(e) => set('businessCategory', e.target.value)}
                    className={selectClass('businessCategory')}
                  >
                    {BUSINESS_CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>{c.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-text-secondary mb-2">
                    Localisation <span className="text-text-muted">(facultatif)</span>
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={detectLocation}
                      disabled={locating}
                      className="inline-flex items-center gap-2 px-3 py-2.5 text-xs font-medium rounded-lg border border-border-medium text-text-primary hover:bg-background-secondary transition-colors disabled:opacity-50"
                    >
                      <MapPin size={14} strokeWidth={1.5} />
                      {locating ? 'Localisation…' : 'Me localiser'}
                    </button>
                    <input
                      type="text"
                      placeholder="Latitude"
                      value={formData.latitude}
                      onChange={(e) => set('latitude', e.target.value)}
                      className={plainInputClass('latitude')}
                    />
                    <input
                      type="text"
                      placeholder="Longitude"
                      value={formData.longitude}
                      onChange={(e) => set('longitude', e.target.value)}
                      className={plainInputClass('longitude')}
                    />
                  </div>
                  {errors.location && <p className="text-xs text-red-500 mt-1">{errors.location}</p>}
                </div>
              </div>
            </>
          )}

          {activeTab === 'driver' && (
            <>
              <div className="rounded-lg border border-border-light p-4 space-y-4">
                <div className="flex items-center gap-2">
                  <Bike size={16} className="text-text-secondary" strokeWidth={1.5} />
                  <p className="text-xs font-semibold text-text-primary uppercase tracking-wide">Votre profil de livreur</p>
                </div>
                <div>
                  <label className="block text-xs text-text-secondary mb-2">Type de véhicule</label>
                  <select
                    value={formData.vehicleType}
                    onChange={(e) => set('vehicleType', e.target.value)}
                    className={selectClass('vehicleType')}
                  >
                    {VEHICLE_TYPES.map((v) => (
                      <option key={v.value} value={v.value}>{v.label}</option>
                    ))}
                  </select>
                  {errors.vehicleType && <p className="text-xs text-red-500 mt-1">{errors.vehicleType}</p>}
                </div>
                {formData.vehicleType === 'CAR' && (
                  <>
                    <div>
                      <label className="block text-xs text-text-secondary mb-2">Catégorie du véhicule</label>
                      <select
                        value={formData.vehicleCategory}
                        onChange={(e) => set('vehicleCategory', e.target.value)}
                        className={selectClass('vehicleCategory')}
                      >
                        {VEHICLE_CATEGORIES.map((c) => (
                          <option key={c.value} value={c.value}>{c.label}</option>
                        ))}
                      </select>
                    </div>
                    <div className="flex items-center gap-3 p-3 bg-background-secondary rounded-md">
                      <label className="text-sm text-text-secondary flex-1">Véhicule climatisé</label>
                      <button
                        type="button"
                        onClick={() => set('hasAirConditioning', !formData.hasAirConditioning)}
                        className={`w-10 h-6 rounded-full transition-colors ${
                          formData.hasAirConditioning ? 'bg-accent-primary' : 'bg-background-tertiary'
                        }`}
                      >
                        <div className={`w-5 h-5 bg-white rounded-full transition-transform ${
                          formData.hasAirConditioning ? 'translate-x-5' : 'translate-x-0.5'
                        }`} />
                      </button>
                    </div>
                  </>
                )}
                <div>
                  <label className="block text-xs text-text-secondary mb-2">
                    Numéro de permis <span className="text-text-muted">(facultatif)</span>
                  </label>
                  <input
                    type="text"
                    placeholder="Ex : BF-123-456"
                    value={formData.driverLicenseNumber}
                    onChange={(e) => set('driverLicenseNumber', e.target.value)}
                    className={plainInputClass('driverLicenseNumber')}
                  />
                </div>
              </div>
            </>
          )}

          {/* ─── Documents KYC ─── */}
          {activeTab !== 'client' && (
            <div className="rounded-lg border border-border-light p-4 space-y-4">
              <div className="flex items-center gap-2">
                <Upload size={16} className="text-text-secondary" strokeWidth={1.5} />
                <p className="text-xs font-semibold text-text-primary uppercase tracking-wide">
                  Documents (pièce jointe) — JPG, PNG ou PDF, max 10 Mo
                </p>
              </div>
              {activeTab === 'agency' ? (
                <>
                  <KycFilePicker label="Pièce d’identité du responsable" required
                    error={errors.identityCard} file={files.identityCard}
                    onChange={(file) => setFiles((previous) => ({ ...previous, identityCard: file }))} />
                  <KycFilePicker label="Justificatif d’immatriculation de la société" required
                    error={errors.companyRegistration} file={files.companyRegistration}
                    onChange={(file) => setFiles((previous) => ({ ...previous, companyRegistration: file }))} />
                </>
              ) : activeTab === 'merchant' ? (
                <>
                  <KycFilePicker
                    field="identityCard"
                    label={KYC_LABELS.identityCard}
                    required
                    error={errors.identityCard}
                    file={files.identityCard}
                    onChange={(file) => setFiles((f) => ({ ...f, identityCard: file }))}
                  />
                  <KycFilePicker
                    field="vehicleRegistration"
                    label={KYC_LABELS.vehicleRegistration}
                    required={activeTab === 'driver' && formData.vehicleType !== 'BICYCLE'}
                    error={errors.vehicleRegistration}
                    file={files.vehicleRegistration}
                    onChange={(file) => setFiles((f) => ({ ...f, vehicleRegistration: file }))}
                  />
                </>
              ) : (
                <>
                  <KycFilePicker
                    field="driverLicense"
                    label={KYC_LABELS.driverLicense}
                    required
                    error={errors.driverLicense}
                    file={files.driverLicense}
                    onChange={(file) => setFiles((f) => ({ ...f, driverLicense: file }))}
                  />
                  <KycFilePicker
                    field="identityCard"
                    label={KYC_LABELS.identityCard}
                    required
                    error={errors.identityCard}
                    file={files.identityCard}
                    onChange={(file) => setFiles((f) => ({ ...f, identityCard: file }))}
                  />
                  <KycFilePicker
                    field="vehicleRegistration"
                    label={KYC_LABELS.vehicleRegistration}
                    required={formData.vehicleType !== 'BICYCLE'}
                    error={errors.vehicleRegistration}
                    file={files.vehicleRegistration}
                    onChange={(file) => setFiles((f) => ({ ...f, vehicleRegistration: file }))}
                  />
                </>
              )}
            </div>
          )}

          <div>
            <label htmlFor="register-password" className="block text-xs mb-2">Mot de passe</label>
            <div className="relative">
              <Lock size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-text-secondary" strokeWidth={1.5} />
              <input
                type="password"
                placeholder="••••••••"
                id="register-password"
                autoComplete="new-password"
                value={formData.password}
                onChange={(e) => set('password', e.target.value)}
                className={inputClass('password')}
              />
            </div>
            {errors.password && <p className="text-xs text-red-500 mt-1">{errors.password}</p>}
          </div>

          <div>
            <label htmlFor="register-confirmPassword" className="block text-xs mb-2">Confirmer le mot de passe</label>
            <div className="relative">
              <Lock size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-text-secondary" strokeWidth={1.5} />
              <input
                type="password"
                placeholder="••••••••"
                id="register-confirmPassword"
                autoComplete="new-password"
                value={formData.confirmPassword}
                onChange={(e) => set('confirmPassword', e.target.value)}
                className={inputClass('confirmPassword')}
              />
            </div>
            {errors.confirmPassword && <p className="text-xs text-red-500 mt-1">{errors.confirmPassword}</p>}
          </div>

          <div>
            <label htmlFor="register-referralCode" className="block text-xs mb-2">
              Code de parrainage <span className="text-text-muted">(facultatif)</span>
            </label>
            <div className="relative">
              <CreditCard size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-text-secondary" strokeWidth={1.5} />
              <input
                type="text"
                placeholder="Ex : AMARA-4F2B"
                id="register-referralCode"
                value={formData.referralCode}
                onChange={(e) => set('referralCode', e.target.value)}
                className={inputClass('referralCode')}
              />
            </div>
          </div>

          {/* ⚖️ PACK LÉGAL — case à cocher obligatoire (CGU + confidentialité) */}
          <div
            className={`rounded-lg border p-4 transition-colors ${
              errors.legal
                ? 'border-red-300 bg-red-50'
                : acceptedLegal
                  ? 'border-border-medium bg-background-secondary/60'
                  : 'border-border-light'
            }`}
          >
            <label className="flex items-start gap-3 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={acceptedLegal}
                onChange={(e) => {
                  setAcceptedLegal(e.target.checked);
                  if (e.target.checked) setErrors((er) => ({ ...er, legal: '' }));
                }}
                className="mt-0.5 w-4 h-4 shrink-0"
                style={{ accentColor: 'var(--kw-accent-ink)' }}
              />
              <span className="text-xs text-text-secondary leading-relaxed">
                J’ai lu et j’accepte les{' '}
                {/* Nouvel onglet : la navigation SPA viderait le formulaire en cours */}
                <Link to="/terms" target="_blank" rel="noopener noreferrer" className="font-medium text-accent-primary underline">
                  Conditions Générales d’Utilisation
                </Link>{' '}
                et la{' '}
                <Link to="/privacy" target="_blank" rel="noopener noreferrer" className="font-medium text-accent-primary underline">
                  Politique de Confidentialité
                </Link>{' '}
                de Koliwa. L’acceptation est enregistrée (version du document, date et heure).{' '}
                {legalLoading && <span className="text-text-muted">(lecture des versions…)</span>}
              </span>
            </label>
            {errors.legal && <p className="text-xs text-red-500 mt-2">{errors.legal}</p>}
          </div>

          {submitError && (
            <div className="bg-red-50 border border-red-100 text-error px-4 py-3 rounded-lg text-sm">
              {submitError}
              {pinHint && (
                <button
                  type="button"
                  onClick={() => navigate('/auth')}
                  className="mt-2 w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold text-white transition-opacity hover:opacity-90"
                  style={{ backgroundColor: ACCENT }}
                >
                  <LogIn size={15} />
                  Se connecter avec mon code PIN
                </button>
              )}
            </div>
          )}

          {/* Submit Button */}
          <button
            type="submit"
            disabled={loading}
            className="register-submit w-full px-4 py-3 text-sm font-medium text-white transition-colors disabled:opacity-60"
          >
            {loading
              ? 'Envoi en cours…'
              : activeTab === 'client'
                ? 'Créer mon compte client'
                : activeTab === 'merchant'
                  ? 'Envoyer ma candidature marchand'
                  : 'Envoyer ma candidature livreur'}
          </button>
        </form>

        {activeTab !== 'client' && (
          <div className="mt-4 flex items-start gap-2 text-xs text-text-secondary bg-background-secondary rounded-lg px-4 py-3">
            <Car size={14} className="mt-0.5 shrink-0" strokeWidth={1.5} />
            <p>
              Votre dossier est examiné par notre équipe avant activation du compte.
              Vous recevrez vos identifiants de connexion par SMS dès validation.
            </p>
          </div>
        )}

        {/* Login Link */}
        <div className="text-center mt-6">
          <p className="text-sm text-text-secondary">
            Vous avez déjà un compte ?{' '}
            <button
              onClick={() => navigate('/auth')}
              className="font-medium text-accent-primary hover:underline"
            >
              Se connecter
            </button>
          </p>
        </div>
        </div>
        </div>
        </div>
      </div>
    </div>
  );
};

const KycFilePicker = ({ label, required, error, file, onChange, accept = 'image/*,.pdf' }) => {
  const id = `kyc-${label.toLowerCase().replace(/[^a-z]+/g, '-')}`;
  return (
    <div>
      <label className="block text-xs text-text-secondary mb-2">
        {label} {required && <span className="text-error">*</span>}
      </label>
      <label
        htmlFor={id}
        className="register-upload flex items-center justify-center gap-2 w-full py-3 bg-background-secondary border-2 border-dashed border-border-medium hover:border-border-dark transition-colors cursor-pointer text-xs text-text-secondary"
      >
        <Upload size={15} strokeWidth={1.5} />
        <span className="truncate max-w-[70%]">
          {file ? file.name : 'Cliquez pour choisir un fichier'}
        </span>
      </label>
      <input
        id={id}
        type="file"
        accept={accept}
        className="hidden"
        onChange={(e) => onChange(e.target.files?.[0] || null)}
      />
      {error && <p className="text-xs text-red-500 mt-1">{error}</p>}
    </div>
  );
};

export default Register;
