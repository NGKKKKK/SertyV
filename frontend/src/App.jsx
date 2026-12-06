import { useCallback, useEffect, useState } from 'react'
import './App.css'

const API_BASE = `${(import.meta.env.VITE_API_URL || 'http://localhost:3000').replace(/\/+$/, '')}/api`
const loadEthers = () => import('ethers')
const NOTIFICATION_ACTION_TIMEOUT_MS = 10000

function errorDescription(error, fallback = 'Đã xảy ra lỗi.') {
  const code = error?.code ?? error?.error?.code ?? error?.info?.error?.code
  const numericCode = Number(code)

  if (code === 'ACTION_REJECTED' || numericCode === 4001 || /user rejected|ethers-user-denied/i.test(error?.message || '')) {
    return 'Bạn đã từ chối yêu cầu trong ví.'
  }
  if (code === 'INSUFFICIENT_FUNDS') return 'Ví không đủ số dư để thực hiện giao dịch.'
  if (code === 'NETWORK_ERROR' || code === 'SERVER_ERROR') return 'Không thể kết nối mạng blockchain. Vui lòng thử lại.'
  if (code === 'TIMEOUT') return 'Mạng phản hồi quá lâu. Vui lòng thử lại.'
  if (code === 'CALL_EXCEPTION') return 'Giao dịch bị hợp đồng từ chối. Kiểm tra dữ liệu và quyền truy cập.'
  if (code === 'BAD_DATA') return 'Không thể đọc dữ liệu từ blockchain.'
  if (code === 'UNPREDICTABLE_GAS_LIMIT') return 'Không thể ước tính phí giao dịch. Kiểm tra dữ liệu và quyền truy cập.'
  if (code === 'NONCE_EXPIRED') return 'Giao dịch đã hết hạn. Làm mới rồi thử lại.'

  const message = error?.shortMessage || error?.message
  if (typeof message !== 'string' || !message.trim()) return fallback
  const description = message.trim()
  if (/could not coalesce error|missing revert data|execution reverted|could not decode result data/i.test(description)) {
    return 'Không thể hoàn thành yêu cầu trên blockchain. Kiểm tra dữ liệu và quyền truy cập.'
  }
  if (/failed to fetch|fetch failed|networkerror|network request failed/i.test(description)) {
    return 'Không thể kết nối máy chủ. Vui lòng thử lại.'
  }
  if (description.length > 180 || /\b(info|payload)=\{/i.test(description)) return fallback
  return description
}

async function apiRequest(path, { method = 'GET', body, token, timeoutMs } = {}) {
  const controller = timeoutMs && typeof AbortController !== 'undefined' ? new AbortController() : null
  const timeoutId = controller ? window.setTimeout(() => controller.abort(), timeoutMs) : null
  try {
    const response = await fetch(`${API_BASE}${path}`, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...(controller ? { signal: controller.signal } : {}),
    })
    const data = response.status === 204 ? null : await response.json().catch(() => null)
    if (!response.ok) {
      throw new Error(data?.error?.message || `Yêu cầu thất bại (${response.status})`)
    }
    return data
  } catch (error) {
    if (controller?.signal.aborted) throw new Error('Yêu cầu quá thời gian. Vui lòng thử lại.')
    throw error
  } finally {
    if (timeoutId) window.clearTimeout(timeoutId)
  }
}

async function restoreSession(sessionToken, authType, isActive, onSuccess, onFailure) {
  try {
    const data = await apiRequest(authType === 'email' ? '/auth/email/me' : '/auth/me', { token: sessionToken })
    if (isActive()) onSuccess(data)
  } catch {
    if (isActive()) onFailure()
  }
}

function Card({ eyebrow, title, description, children, className = '' }) {
  return (
    <section className={`card ${className}`}>
      <div className="card-heading">
        {eyebrow && <span className="eyebrow">{eyebrow}</span>}
        <h2>{title}</h2>
        {description && <p className="card-description">{description}</p>}
      </div>
      {children}
    </section>
  )
}

function Field({ label, hint, ...props }) {
  return (
    <label className="field">
      <span>{label}</span>
      <input {...props} />
      {hint && <small>{hint}</small>}
    </label>
  )
}

function CertificateDetails({ certificate }) {
  if (!certificate) return null
  const fields = [
    ['Mã chứng chỉ', certificate.id || certificate.certificateId],
    ['Sinh viên', certificate.studentName],
    ...(certificate.studentId
      ? [['ID người dùng', certificate.studentId]]
      : [['Địa chỉ sinh viên', certificate.studentAddress]]),
    ['Đơn vị cấp', certificate.issuerName || certificate.issuerAddress],
    ['Khóa học', certificate.courseTitle],
    ['Ngày cấp', certificate.issueDateISO ? new Date(certificate.issueDateISO).toLocaleString('vi-VN') : '—'],
    ['Hạn sử dụng', certificate.neverExpires ? 'Không thời hạn' : certificate.expiryDateISO ? new Date(certificate.expiryDateISO).toLocaleString('vi-VN') : '—'],
    [certificate.userIdCommitment ? 'Commitment ID on-chain' : 'Hash on-chain', certificate.userIdCommitment || certificate.certificateHash],
    ...(certificate.userIdCommitment ? [['Commitment chứng chỉ', certificate.certificateHash]] : []),
  ]
  return (
    <div className="result-panel">
      <div className="result-title">
        <strong>Thông tin chứng chỉ</strong>
        <span className={`status-pill status-${(certificate.status || '').toLowerCase()}`}>
          {certificate.status || (certificate.isValid ? 'HỢP LỆ' : 'ĐÃ THU HỒI')}
        </span>
      </div>
      <dl className="detail-list">
        {fields.map(([label, value]) => (
          <div className="detail-row" key={label}>
            <dt>{label}</dt>
            <dd title={value || ''}>{value || '—'}</dd>
          </div>
        ))}
      </dl>
      {certificate.verificationSalts && (
        <details className="verification-data">
          <summary>Dữ liệu tự kiểm chứng</summary>
          <p>Chỉ chia sẻ các salt này với bên cần xác minh chứng chỉ; chúng giúp đối chiếu ID và metadata với commitment on-chain.</p>
          <dl className="detail-list">
            <div className="detail-row"><dt>Salt ID</dt><dd title={certificate.verificationSalts.userId}>{certificate.verificationSalts.userId}</dd></div>
            <div className="detail-row"><dt>Salt metadata</dt><dd title={certificate.verificationSalts.content}>{certificate.verificationSalts.content}</dd></div>
          </dl>
        </details>
      )}
      {typeof certificate.hashMatches === 'boolean' && (
        <p className={certificate.hashMatches ? 'inline-success' : 'inline-error'}>
          {certificate.hashMatches ? 'Hash khớp với dữ liệu trên blockchain.' : 'Hash không khớp với dữ liệu trên blockchain.'}
        </p>
      )}
    </div>
  )
}

function notificationContent(notification) {
  const { data = {} } = notification
  switch (notification.type) {
    case 'INSTITUTION_REGISTERED':
      return {
        title: 'Đã đăng ký tổ chức',
        detail: `${data.name} · Chờ quản trị viên xác minh`,
      }
    case 'INSTITUTION_VERIFICATION_REQUESTED':
      return {
        title: 'Tổ chức cần được xác minh',
        detail: data.name || data.institutionAddress,
      }
    case 'INSTITUTION_VERIFIED':
      return {
        title: 'Tổ chức đã được xác minh',
        detail: data.institutionAddress,
      }
    case 'INSTITUTION_VERIFICATION_REVOKED':
      return {
        title: 'Đã gỡ quyền cấp chứng chỉ',
        detail: data.institutionName || data.institutionAddress,
      }
    case 'CERTIFICATE_ISSUED':
      return {
        title: `Bạn nhận được chứng chỉ #${data.certificateId}`,
        detail: `Đơn vị cấp: ${data.issuerName || 'Không xác định'}`,
      }
    case 'CERTIFICATE_ISSUED_BY_YOU': {
      const recipient = data.userId
        || (data.studentAddress ? `${data.studentAddress.slice(0, 6)}…${data.studentAddress.slice(-4)}` : 'tài khoản email')
      return {
        title: `Đã cấp chứng chỉ cho ${recipient}`,
        detail: `Mã chứng chỉ #${data.certificateId}`,
      }
    }
    default:
      return { title: 'Thông báo blockchain', detail: '' }
  }
}

function NotificationCenter({ token, authType, onOpenCertificate }) {
  const [isOpen, setIsOpen] = useState(false)
  const [notifications, setNotifications] = useState([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [total, setTotal] = useState(0)
  const [offset, setOffset] = useState(0)
  const [syncing, setSyncing] = useState(false)
  const [loading, setLoading] = useState(true)
  const [workingId, setWorkingId] = useState('')
  const [error, setError] = useState('')
  const limit = 10
  const notificationsPath = authType === 'email' ? '/account/notifications' : '/notifications'

  useEffect(() => {
    let active = true
    let pending = false
    const loadNotifications = async () => {
      if (pending) return
      pending = true
      try {
        const page = await apiRequest(`${notificationsPath}?offset=${offset}&limit=${limit}`, { token })
        if (!active) return
        setNotifications(page.notifications)
        setUnreadCount(page.unreadCount)
        setTotal(page.total)
        setSyncing(page.syncing)
        setError('')
      } catch (requestError) {
        if (active) setError(errorDescription(requestError, 'Không thể tải thông báo.'))
      } finally {
        pending = false
        if (active) setLoading(false)
      }
    }

    loadNotifications()
    const intervalId = window.setInterval(loadNotifications, 15000)
    return () => {
      active = false
      window.clearInterval(intervalId)
    }
  }, [authType, notificationsPath, offset, token])

  const markRead = async notification => {
    setWorkingId(notification.id)
    setError('')
    try {
      await apiRequest(`${notificationsPath}/${encodeURIComponent(notification.id)}/read`, {
        method: 'POST',
        token,
        timeoutMs: NOTIFICATION_ACTION_TIMEOUT_MS,
      })
      setNotifications(current => current.map(item => (
        item.id === notification.id ? { ...item, isRead: true } : item
      )))
      if (!notification.isRead) setUnreadCount(count => Math.max(0, count - 1))
    } catch (requestError) {
      setError(errorDescription(requestError, 'Không thể đánh dấu thông báo đã đọc.'))
    } finally {
      setWorkingId('')
    }
  }

  const openNotification = async notification => {
    if (notification.type !== 'CERTIFICATE_ISSUED') {
      if (!notification.isRead) await markRead(notification)
      return
    }

    setWorkingId(notification.id)
    setError('')
    try {
      await onOpenCertificate(notification.data.certificateId)
      if (!notification.isRead) {
        await apiRequest(`${notificationsPath}/${encodeURIComponent(notification.id)}/read`, {
          method: 'POST',
          token,
          timeoutMs: NOTIFICATION_ACTION_TIMEOUT_MS,
        })
        setNotifications(current => current.map(item => (
          item.id === notification.id ? { ...item, isRead: true } : item
        )))
        setUnreadCount(count => Math.max(0, count - 1))
      }
      setIsOpen(false)
    } catch (requestError) {
      setError(errorDescription(requestError, 'Không thể mở chứng chỉ.'))
    } finally {
      setWorkingId('')
    }
  }

  const markAllRead = async () => {
    setWorkingId('all')
    setError('')
    try {
      await apiRequest(`${notificationsPath}/read-all`, {
        method: 'POST',
        token,
        timeoutMs: NOTIFICATION_ACTION_TIMEOUT_MS,
      })
      setNotifications(current => current.map(item => ({ ...item, isRead: true })))
      setUnreadCount(0)
    } catch (requestError) {
      setError(errorDescription(requestError, 'Không thể đánh dấu tất cả đã đọc.'))
    } finally {
      setWorkingId('')
    }
  }

  return (
    <div className="notification-center">
      <button
        className="notification-toggle"
        type="button"
        aria-label={unreadCount ? `${unreadCount} thông báo chưa đọc` : 'Thông báo'}
        aria-expanded={isOpen}
        aria-controls="notification-panel"
        onClick={() => setIsOpen(open => !open)}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" />
        </svg>
        {unreadCount > 0 && <span className="notification-badge">{unreadCount > 99 ? '99+' : unreadCount}</span>}
      </button>
      {isOpen && (
        <section className="notification-panel" id="notification-panel" aria-label="Thông báo">
          <div className="notification-heading">
            <div>
              <strong>Thông báo</strong>
              <span>{unreadCount} chưa đọc</span>
            </div>
            <button
              className="button button-text button-small"
              type="button"
              disabled={!unreadCount || syncing || Boolean(workingId)}
              onClick={markAllRead}
              title={syncing ? 'Đợi đồng bộ hoàn tất để đánh dấu toàn bộ' : undefined}
            >
              Đọc tất cả
            </button>
          </div>
          {syncing && <p className="notification-sync">Đang đồng bộ lịch sử blockchain…</p>}
          {error && <p className="notification-error" role="alert">{error}</p>}
          {loading && notifications.length === 0 ? (
            <p className="notification-empty">Đang tải thông báo…</p>
          ) : notifications.length === 0 ? (
            <p className="notification-empty">Chưa có thông báo nào.</p>
          ) : (
            <div className="notification-list">
              {notifications.map(notification => {
                const content = notificationContent(notification)
                return (
                  <article className={`notification-item ${notification.isRead ? '' : 'is-unread'}`} key={notification.id}>
                    <button
                      className="notification-content"
                      type="button"
                      disabled={Boolean(workingId) || (notification.type !== 'CERTIFICATE_ISSUED' && notification.isRead)}
                      onClick={() => openNotification(notification)}
                    >
                      <span className="notification-title">{content.title}</span>
                      {content.detail && <span className="notification-detail" title={content.detail}>{content.detail}</span>}
                      <span className="notification-meta">
                        {notification.blockNumber != null
                          ? `Block #${notification.blockNumber}`
                          : new Date(notification.createdAt).toLocaleString('vi-VN')}
                      </span>
                    </button>
                    {!notification.isRead && notification.type !== 'CERTIFICATE_ISSUED' && (
                      <button
                        className="notification-read"
                        type="button"
                        aria-label="Đánh dấu đã đọc"
                        disabled={Boolean(workingId)}
                        onClick={() => markRead(notification)}
                      >✓</button>
                    )}
                  </article>
                )
              })}
            </div>
          )}
          {total > limit && (
            <div className="notification-pagination">
              <button
                className="button button-outline button-small"
                type="button"
                disabled={!offset || loading}
                onClick={() => setOffset(Math.max(0, offset - limit))}
              >Mới hơn</button>
              <span>{offset + 1}–{Math.min(offset + limit, total)} / {total}</span>
              <button
                className="button button-outline button-small"
                type="button"
                disabled={offset + limit >= total || loading}
                onClick={() => setOffset(offset + limit)}
              >Cũ hơn</button>
            </div>
          )}
        </section>
      )}
    </div>
  )
}

const organizationTypeOptions = [
  ['educational', 'Trường học / cơ sở giáo dục'],
  ['training_center', 'Trung tâm đào tạo'],
  ['company', 'Doanh nghiệp'],
  ['public_organization', 'Cơ quan / tổ chức công'],
  ['other', 'Khác'],
]

function organizationTypeLabel(value) {
  return organizationTypeOptions.find(([type]) => type === value)?.[1] || value
}

function AuthPanel({ eyebrow, title, description, onBack, children }) {
  return (
    <section className="auth-page">
      <div className="auth-card">
        <button className="auth-back" type="button" onClick={onBack}>← Quay lại</button>
        <span className="eyebrow">{eyebrow}</span>
        <h1>{title}</h1>
        {description && <p className="auth-description">{description}</p>}
        {children}
      </div>
    </section>
  )
}

function AuthChoice({ title, description, icon, onClick, disabled = false }) {
  return (
    <button className="auth-choice" type="button" onClick={onClick} disabled={disabled}>
      <span className="auth-choice-icon" aria-hidden="true">{icon}</span>
      <span className="auth-choice-copy">
        <strong>{title}</strong>
        <small>{description}</small>
      </span>
      <span className="auth-choice-arrow" aria-hidden="true">→</span>
    </button>
  )
}

function EmailAuthForm({ mode, initialEmail, onBack, onAuthenticated, onSwitchToRegister }) {
  const [email, setEmail] = useState(initialEmail)
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')

  const register = async event => {
    event.preventDefault()
    if (password !== confirmPassword) {
      setError('Hai mật khẩu không khớp.')
      return
    }
    setBusy('register')
    setError('')
    try {
      const result = await apiRequest('/auth/email/register', {
        method: 'POST',
        body: { email, password },
      })
      onAuthenticated(result)
    } catch (requestError) {
      setError(errorDescription(requestError, 'Không thể tạo tài khoản email.'))
    } finally {
      setBusy('')
    }
  }

  const login = async event => {
    event.preventDefault()
    setBusy('login')
    setError('')
    try {
      const result = await apiRequest('/auth/email/login', {
        method: 'POST',
        body: { email, password },
      })
      onAuthenticated(result)
    } catch (requestError) {
      setError(errorDescription(requestError, 'Email hoặc mật khẩu không chính xác.'))
    } finally {
      setBusy('')
    }
  }

  const submit = mode === 'login' ? login : register

  return (
    <AuthPanel
      eyebrow={mode === 'login' ? 'ĐĂNG NHẬP NGƯỜI DÙNG' : 'ĐĂNG KÝ NGƯỜI DÙNG'}
      title={mode === 'login' ? 'Đăng nhập bằng email' : 'Tạo tài khoản email'}
      description={mode === 'login'
        ? 'Nhập email và mật khẩu để đăng nhập.'
        : 'Tạo tài khoản demo bằng email và mật khẩu, không cần xác thực hộp thư.'}
      onBack={onBack}
    >
      <form className="form-stack" onSubmit={submit}>
        <Field label="Email" type="email" autoComplete="email" placeholder="ban@example.com" value={email} onChange={event => setEmail(event.target.value)} required />
        {mode === 'register' && (
          <>
            <Field label="Mật khẩu" type="password" autoComplete="new-password" minLength={12} maxLength={128} value={password} onChange={event => setPassword(event.target.value)} required />
            <Field label="Nhập lại mật khẩu" type="password" autoComplete="new-password" minLength={12} maxLength={128} value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} required />
          </>
        )}
        {mode === 'login' && <Field label="Mật khẩu" type="password" autoComplete="current-password" maxLength={128} value={password} onChange={event => setPassword(event.target.value)} required />}
        {error && <p className="inline-error" role="alert">{error}</p>}
        <button className="button button-primary" disabled={Boolean(busy)}>
          {busy === 'register' ? 'Đang tạo tài khoản…' : busy === 'login' ? 'Đang đăng nhập…' : mode === 'login' ? 'Đăng nhập' : 'Tạo tài khoản'}
        </button>
        {mode === 'login' && onSwitchToRegister && (
          <button className="button button-text button-small" type="button" onClick={() => onSwitchToRegister(email)}>Tài khoản cũ chưa có mật khẩu? Tạo lại</button>
        )}
      </form>
      <p className="form-note">{mode === 'login'
        ? 'Tài khoản email chỉ có quyền xem. Mật khẩu được bảo vệ bằng mã hóa một chiều.'
        : 'Chế độ demo không xác thực email. Email cần đúng định dạng; mật khẩu từ 12 ký tự.'}</p>
    </AuthPanel>
  )
}

function AuthenticationInterface({
  screen,
  setScreen,
  onWalletLogin,
  onOrganizationConnect,
  onEmailAuthenticated,
  onEmailLegacyRegistration,
  emailDraft,
  identity,
  organizationForm,
  setOrganizationForm,
  organizationTransactionHash,
  onOrganizationSubmit,
  busy,
}) {
  if (screen === 'user-login') {
    return (
      <AuthPanel
        eyebrow="ĐĂNG NHẬP NGƯỜI DÙNG"
        title="Chọn phương thức đăng nhập"
        description="Đăng nhập bằng ví hoặc bằng tài khoản email."
        onBack={() => setScreen('home')}
      >
        <div className="auth-choice-list">
          <AuthChoice title="Đăng nhập bằng ví MetaMask" description="Kết nối ví và ký thông điệp xác thực." icon="◈" onClick={onWalletLogin} disabled={Boolean(busy)} />
          <AuthChoice title="Đăng nhập bằng email" description="Dùng email và mật khẩu, không cần OTP." icon="@" onClick={() => setScreen('email-login')} />
        </div>
      </AuthPanel>
    )
  }

  if (screen === 'email-login' || screen === 'email-register') {
    return (
      <EmailAuthForm
        key={screen}
        mode={screen === 'email-login' ? 'login' : 'register'}
        initialEmail={emailDraft}
        onBack={() => setScreen(screen === 'email-login' ? 'user-login' : 'register')}
        onAuthenticated={onEmailAuthenticated}
        onSwitchToRegister={screen === 'email-login' ? onEmailLegacyRegistration : undefined}
      />
    )
  }

  if (screen === 'register') {
    return (
      <AuthPanel
        eyebrow="ĐĂNG KÝ TÀI KHOẢN"
        title="Bạn muốn đăng ký loại tài khoản nào?"
        description="Chọn tài khoản người dùng hoặc gửi yêu cầu đăng ký tổ chức."
        onBack={() => setScreen('home')}
      >
        <div className="auth-choice-list">
          <AuthChoice title="Đăng ký người dùng" description="Tạo tài khoản demo bằng email và mật khẩu." icon="@" onClick={() => setScreen('email-register')} />
          <AuthChoice title="Đăng ký tổ chức" description="Kết nối ví, nhập thông tin tổ chức và gửi yêu cầu." icon="◈" onClick={() => setScreen('organization-register')} />
        </div>
      </AuthPanel>
    )
  }

  if (screen === 'organization-register') {
    const walletIdentity = identity?.authType === 'wallet'
    const alreadyRegistered = walletIdentity && identity.roles.includes('INSTITUTION')

    return (
      <AuthPanel
        eyebrow="ĐĂNG KÝ TỔ CHỨC"
        title={walletIdentity ? (alreadyRegistered ? 'Hồ sơ tổ chức' : 'Thông tin tổ chức') : 'Kết nối ví tổ chức'}
        description="Tên tổ chức được ghi trên blockchain; email và loại hình được lưu riêng trong hệ thống."
        onBack={() => setScreen('register')}
      >
        {!walletIdentity ? (
          <div className="auth-connect">
            <p className="form-note">Dùng ví MetaMask của tổ chức. Ví sẽ xác thực quyền sở hữu trước khi bạn điền thông tin.</p>
            <button className="button button-primary" type="button" onClick={onOrganizationConnect} disabled={Boolean(busy)}>
              {busy === 'organization-connect' ? 'Đang kết nối ví…' : 'Kết nối ví MetaMask'}
            </button>
          </div>
        ) : (
          <form className="form-stack" onSubmit={onOrganizationSubmit}>
            {!alreadyRegistered && !organizationTransactionHash && (
              <Field label="Tên tổ chức" autoComplete="organization" maxLength={256} placeholder="Tên trường / đơn vị" value={organizationForm.name} onChange={event => setOrganizationForm({ ...organizationForm, name: event.target.value })} required />
            )}
            <Field label="Email liên hệ" type="email" autoComplete="email" maxLength={254} placeholder="contact@example.com" value={organizationForm.contactEmail} onChange={event => setOrganizationForm({ ...organizationForm, contactEmail: event.target.value })} required />
            <label className="field">
              <span>Loại tổ chức</span>
              <select value={organizationForm.organizationType} onChange={event => setOrganizationForm({ ...organizationForm, organizationType: event.target.value })} required>
                <option value="" disabled>Chọn loại tổ chức</option>
                {organizationTypeOptions.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
              </select>
            </label>
            <p className="form-note">
              {alreadyRegistered
                ? 'Ví này đã đăng ký on-chain. Lưu thông tin liên hệ riêng vào hồ sơ tổ chức.'
                : organizationTransactionHash
                ? `Giao dịch đăng ký đã thành công (${organizationTransactionHash}). Nếu lưu hồ sơ bị lỗi, gửi lại để thử lưu metadata mà không tạo giao dịch mới.`
                : 'Khi gửi, MetaMask yêu cầu ký giao dịch đăng ký. Tên sẽ công khai on-chain; email và loại tổ chức chỉ hiển thị trong trang admin.'}
            </p>
            <button className="button button-primary" disabled={Boolean(busy)}>
              {busy === 'organization-register' ? 'Đang gửi yêu cầu…' : alreadyRegistered || organizationTransactionHash ? 'Lưu thông tin tổ chức' : 'Gửi yêu cầu đăng ký tổ chức'}
            </button>
          </form>
        )}
      </AuthPanel>
    )
  }

  return null
}

function AdminOrganizationDashboard({ token, busy, runAction, verifyInstitution, revokeInstitutionVerification }) {
  const [institutions, setInstitutions] = useState({ pending: [], verified: [], syncing: false })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)

  useEffect(() => {
    let active = true
    let pending = false
    const load = async () => {
      if (pending) return
      pending = true
      try {
        const result = await apiRequest('/admin/institutions', { token })
        if (active) {
          setInstitutions(result)
          setError('')
        }
      } catch (requestError) {
        if (active) setError(errorDescription(requestError, 'Không thể tải danh sách tổ chức.'))
      } finally {
        pending = false
        if (active) setLoading(false)
      }
    }

    load()
    const intervalId = window.setInterval(load, 15000)
    return () => {
      active = false
      window.clearInterval(intervalId)
    }
  }, [refreshKey, token])

  const runOrganizationAction = (key, action, address) => {
    runAction(key, async () => {
      await action(address)
      setRefreshKey(value => value + 1)
    })
  }

  const organizationTable = (organizations, action, actionLabel, actionClass, busyKey) => (
    <div className="admin-org-table-wrap">
      <table className="admin-org-table">
        <thead>
          <tr>
            <th scope="col">Tổ chức</th>
            <th scope="col">Địa chỉ ví</th>
            <th scope="col">Ngày đăng ký</th>
            <th scope="col">Thông tin liên hệ</th>
            <th scope="col">Thao tác</th>
          </tr>
        </thead>
        <tbody>
          {organizations.map(organization => (
            <tr key={organization.address}>
              <td><strong>{organization.name}</strong></td>
              <td><span className="admin-org-address" title={organization.address}>{organization.address}</span></td>
              <td>{new Date(organization.dateRegisteredISO).toLocaleDateString('vi-VN')}</td>
              <td>
                <div className="admin-org-meta">
                  {organization.contactEmail && <span>{organization.contactEmail}</span>}
                  {organization.organizationType && <span>{organizationTypeLabel(organization.organizationType)}</span>}
                  {!organization.contactEmail && !organization.organizationType && <span>—</span>}
                </div>
              </td>
              <td>
                <button
                  className={`button ${actionClass} button-small`}
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={() => runOrganizationAction(busyKey, action, organization.address)}
                  aria-label={`${actionLabel}: ${organization.name}`}
                >
                  {busy === busyKey ? 'Đang xử lý…' : actionLabel}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )

  return (
    <section className="section-block admin-dashboard">
      <div className="section-heading">
        <div><span className="eyebrow">QUẢN TRỊ</span><h1>Quản lý tổ chức</h1></div>
        <button className="button button-outline button-small" type="button" disabled={loading} onClick={() => setRefreshKey(value => value + 1)}>Làm mới danh sách</button>
      </div>
      <p className="admin-dashboard-note">
        {institutions.syncing
          ? 'Đang đồng bộ lịch sử đăng ký; danh sách sẽ tiếp tục cập nhật tự động.'
          : 'Xác minh yêu cầu mới hoặc gỡ quyền cấp chứng chỉ của tổ chức đã được xác minh.'}
      </p>
      {error && <p className="notification-error" role="alert">{error}</p>}
      <div className="content-grid admin-org-grid">
        <Card eyebrow="YÊU CẦU MỚI" title="Xác minh tổ chức" description="Yêu cầu đăng ký mới sẽ xuất hiện tại đây.">
          {loading && institutions.pending.length === 0 ? <p className="empty-state">Đang tải danh sách…</p>
            : institutions.pending.length === 0 ? <p className="empty-state">Chưa có tổ chức nào chờ xác minh.</p>
              : organizationTable(institutions.pending, verifyInstitution, 'Xác minh', 'button-secondary', 'verify-organization')}
        </Card>
        <Card eyebrow="ĐÃ XÁC MINH" title="Danh sách tổ chức đã xác minh" description="Có thể gỡ quyền cấp chứng chỉ; các chứng chỉ đã cấp không bị ảnh hưởng.">
          {loading && institutions.verified.length === 0 ? <p className="empty-state">Đang tải danh sách…</p>
            : institutions.verified.length === 0 ? <p className="empty-state">Chưa có tổ chức nào được xác minh.</p>
              : organizationTable(institutions.verified, revokeInstitutionVerification, 'Gỡ quyền', 'button-danger', 'revoke-organization')}
        </Card>
      </div>
    </section>
  )
}

function App() {
  const [authType, setAuthType] = useState(() => sessionStorage.getItem('sertyv.authType') || (sessionStorage.getItem('sertyv.emailSessionToken') ? 'email' : 'wallet'))
  const [token, setToken] = useState(() => {
    const savedType = sessionStorage.getItem('sertyv.authType') || (sessionStorage.getItem('sertyv.emailSessionToken') ? 'email' : 'wallet')
    return sessionStorage.getItem(savedType === 'email' ? 'sertyv.emailSessionToken' : 'sertyv.sessionToken') || ''
  })
  const [identity, setIdentity] = useState(null)
  const [walletAddress, setWalletAddress] = useState('')
  const [health, setHealth] = useState(null)
  const [healthError, setHealthError] = useState('')
  const [notice, setNotice] = useState(null)
  const [busy, setBusy] = useState('')
  const [authScreen, setAuthScreen] = useState('home')
  const [emailDraft, setEmailDraft] = useState('')
  const [myCertificates, setMyCertificates] = useState(null)
  const [myCertificatesOffset, setMyCertificatesOffset] = useState(0)
  const [issuedCertificates, setIssuedCertificates] = useState(null)
  const [issuedCertificatesOffset, setIssuedCertificatesOffset] = useState(0)
  const [issuedCertificatesRefreshKey, setIssuedCertificatesRefreshKey] = useState(0)
  const [issuedRecipientQuery, setIssuedRecipientQuery] = useState('')
  const [issuedRecipientFilter, setIssuedRecipientFilter] = useState('')
  const [issuedSearchResults, setIssuedSearchResults] = useState(null)
  const [issuedSearchOffset, setIssuedSearchOffset] = useState(0)
  const [selectedIssuedCertificate, setSelectedIssuedCertificate] = useState(null)
  const [selectedSearchCertificate, setSelectedSearchCertificate] = useState(null)

  const [certificateId, setCertificateId] = useState('')
  const [certificateHash, setCertificateHash] = useState('')
  const [certificate, setCertificate] = useState(null)
  const [studentAddress, setStudentAddress] = useState('')
  const [studentHistory, setStudentHistory] = useState(null)
  const [historyOffset, setHistoryOffset] = useState(0)
  const [organizationForm, setOrganizationForm] = useState({ name: '', contactEmail: '', organizationType: '' })
  const [organizationTransactionHash, setOrganizationTransactionHash] = useState('')
  const [issueForm, setIssueForm] = useState({
    recipientType: 'wallet',
    studentAddress: '',
    userId: '',
    studentName: '',
    courseTitle: '',
    expiryDays: '0',
  })
  const [revokeId, setRevokeId] = useState('')
  const hasRole = role => identity?.roles?.includes(role)
  const isInstitution = identity?.authType === 'wallet' && identity?.roles?.includes('INSTITUTION')
  const isRegularUser = identity?.authType === 'email'
    || (identity?.authType === 'wallet' && !hasRole('ADMIN') && !hasRole('INSTITUTION'))

  useEffect(() => {
    if (!notice) return undefined
    const timeoutId = window.setTimeout(() => {
      setNotice(current => current === notice ? null : current)
    }, 5000)
    return () => window.clearTimeout(timeoutId)
  }, [notice])

  const refreshHealth = useCallback(async () => {
    try {
      const data = await apiRequest('/health')
      setHealth(data)
      setHealthError('')
    } catch (error) {
      setHealth(null)
      setHealthError(errorDescription(error, 'Không thể kiểm tra kết nối backend.'))
    }
  }, [])

  // This effect starts an async health request to synchronize with the backend.
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect
    refreshHealth()
  }, [refreshHealth])

  useEffect(() => {
    let active = true
    if (!token) return () => { active = false }
    restoreSession(token, authType, () => active, setIdentity, () => {
      sessionStorage.removeItem(authType === 'email' ? 'sertyv.emailSessionToken' : 'sertyv.sessionToken')
      sessionStorage.removeItem('sertyv.authType')
      setToken('')
      setIdentity(null)
    })
    return () => { active = false }
  }, [authType, token])

  useEffect(() => {
    if (!window.ethereum || identity?.authType === 'email') return undefined
    const handleAccountsChanged = accounts => {
      const nextAddress = accounts[0] || ''
      setWalletAddress(nextAddress)
      if (!nextAddress || (identity && nextAddress.toLowerCase() !== identity.address.toLowerCase())) {
        sessionStorage.removeItem('sertyv.sessionToken')
        sessionStorage.removeItem('sertyv.authType')
        setToken('')
        setIdentity(null)
      }
    }
    window.ethereum.on?.('accountsChanged', handleAccountsChanged)
    return () => window.ethereum.removeListener?.('accountsChanged', handleAccountsChanged)
  }, [identity])

  useEffect(() => {
    let active = true
    if (!token || !identity || !isRegularUser) return () => { active = false }
    const path = identity.authType === 'email'
      ? '/account/certificates'
      : `/account/wallet-certificates?offset=${myCertificatesOffset}&limit=10`
    apiRequest(path, { token })
      .then(data => { if (active) setMyCertificates({ token, data }) })
      .catch(error => {
        if (active) {
          const description = errorDescription(error, 'Không thể tải chứng chỉ của bạn.')
          setMyCertificates({ token, error: description })
          setNotice({ type: 'error', text: description })
        }
      })
    return () => { active = false }
  }, [identity, isRegularUser, myCertificatesOffset, token])

  useEffect(() => {
    let active = true
    let pending = false
    if (!token || !isInstitution) return () => { active = false }
    const load = async () => {
      if (pending) return
      pending = true
      try {
        const data = await apiRequest(`/account/issued-certificates?offset=${issuedCertificatesOffset}&limit=10`, { token })
        if (active) setIssuedCertificates({ token, data })
      } catch (error) {
        if (active) setIssuedCertificates({
          token,
          error: errorDescription(error, 'Không thể tải danh sách chứng chỉ đã cấp.'),
        })
      } finally {
        pending = false
      }
    }
    load()
    const intervalId = window.setInterval(load, 15000)
    return () => {
      active = false
      window.clearInterval(intervalId)
    }
  }, [isInstitution, issuedCertificatesOffset, issuedCertificatesRefreshKey, token])

  useEffect(() => {
    let active = true
    let pending = false
    if (!token || !isInstitution || !issuedRecipientFilter) return () => { active = false }
    const load = async () => {
      if (pending) return
      pending = true
      try {
        const params = new URLSearchParams({
          recipient: issuedRecipientFilter,
          offset: String(issuedSearchOffset),
          limit: '10',
        })
        const data = await apiRequest(`/account/issued-certificates?${params}`, { token })
        if (active) setIssuedSearchResults({ token, data })
      } catch (error) {
        if (active) setIssuedSearchResults({
          token,
          error: errorDescription(error, 'Không thể tra cứu chứng chỉ đã cấp.'),
        })
      } finally {
        pending = false
      }
    }
    load()
    const intervalId = window.setInterval(load, 15000)
    return () => {
      active = false
      window.clearInterval(intervalId)
    }
  }, [isInstitution, issuedCertificatesRefreshKey, issuedRecipientFilter, issuedSearchOffset, token])

  const runAction = async (key, action) => {
    setBusy(key)
    setNotice(null)
    try {
      await action()
    } catch (error) {
      setNotice({ type: 'error', text: errorDescription(error) })
    } finally {
      setBusy('')
    }
  }

  const connectWallet = async () => {
    if (!window.ethereum) throw new Error('Không tìm thấy ví EVM. Hãy cài MetaMask hoặc ví tương thích.')
    const { BrowserProvider, getAddress } = await loadEthers()
    const provider = new BrowserProvider(window.ethereum)
    const accounts = await provider.send('eth_requestAccounts', [])
    if (!accounts.length) throw new Error('Ví chưa chọn tài khoản.')
    setWalletAddress(getAddress(accounts[0]))
    setNotice({ type: 'success', text: 'Đã kết nối ví. Hãy đăng nhập để sử dụng các chức năng ghi.' })
  }

  const login = async ({ requireInstitution = false, nextScreen = 'home', successMessage } = {}) => {
    if (!window.ethereum) throw new Error('Không tìm thấy ví EVM. Hãy cài MetaMask hoặc ví tương thích.')
    const { BrowserProvider, getAddress } = await loadEthers()
    const provider = new BrowserProvider(window.ethereum)
    const accounts = await provider.send('eth_requestAccounts', [])
    if (!accounts.length) throw new Error('Ví chưa chọn tài khoản.')
    const signer = await provider.getSigner(accounts[0])
    const address = await signer.getAddress()
    const challenge = await apiRequest('/auth/challenge', { method: 'POST', body: { address } })
    const signature = await signer.signMessage(challenge.message)
    const result = await apiRequest('/auth/login', {
      method: 'POST',
      body: { nonce: challenge.nonce, signature },
    })
    const { token: sessionToken, ...user } = result
    if (requireInstitution && !user.roles.includes('INSTITUTION')) {
      await apiRequest('/auth/logout', { method: 'POST', token: sessionToken })
      throw new Error('Ví này chưa đăng ký tổ chức. Hãy chọn “Đăng ký tổ chức” để gửi yêu cầu.')
    }
    sessionStorage.removeItem('sertyv.emailSessionToken')
    sessionStorage.setItem('sertyv.sessionToken', sessionToken)
    sessionStorage.setItem('sertyv.authType', 'wallet')
    setWalletAddress(getAddress(address))
    setIdentity({ ...user, authType: 'wallet' })
    setAuthType('wallet')
    setMyCertificates(null)
    setMyCertificatesOffset(0)
    setCertificate(null)
    setToken(sessionToken)
    setAuthScreen(nextScreen)
    setNotice({ type: 'success', text: successMessage || 'Đăng nhập thành công.' })
  }

  const loginWithEmail = (result, isRegistration = false) => {
    sessionStorage.removeItem('sertyv.sessionToken')
    sessionStorage.setItem('sertyv.emailSessionToken', result.token)
    sessionStorage.setItem('sertyv.authType', 'email')
    setWalletAddress('')
    setIdentity(result.user)
    setAuthType('email')
    setToken(result.token)
    setMyCertificates(null)
    setMyCertificatesOffset(0)
    setCertificate(null)
    setAuthScreen('home')
    setNotice({
      type: 'success',
      text: `${isRegistration ? 'Đăng ký thành công' : 'Đăng nhập thành công'}. ID người dùng: ${result.user.userId}`,
    })
  }

  const logout = async () => {
    if (token) {
      try {
        await apiRequest(authType === 'email' ? '/auth/email/logout' : '/auth/logout', { method: 'POST', token })
      } finally {
        sessionStorage.removeItem(authType === 'email' ? 'sertyv.emailSessionToken' : 'sertyv.sessionToken')
        sessionStorage.removeItem('sertyv.authType')
        setToken('')
        setIdentity(null)
        setAuthType('wallet')
        setMyCertificates(null)
        setMyCertificatesOffset(0)
        setCertificate(null)
        setAuthScreen('home')
      }
    }
  }

  const sendPreparedTransaction = async (path, body, onConfirmedReceipt) => {
    if (!token) throw new Error('Hãy đăng nhập bằng ví trước.')
    if (!window.ethereum) throw new Error('Không tìm thấy ví EVM.')
    const { BrowserProvider, getAddress } = await loadEthers()
    const result = await apiRequest(path, { method: 'POST', body, token })
    const transaction = result.transaction
    if (getAddress(transaction.from) !== getAddress(walletAddress || identity?.address || '')) {
      throw new Error('Ví đang kết nối không khớp với ví đã đăng nhập.')
    }

    const requiredChainId = BigInt(transaction.chainId)
    let provider = new BrowserProvider(window.ethereum)
    let network = await provider.getNetwork()
    if (network.chainId !== requiredChainId) {
      const chainIdHex = `0x${requiredChainId.toString(16)}`
      try {
        await window.ethereum.request({
          method: 'wallet_switchEthereumChain',
          params: [{ chainId: chainIdHex }],
        })
      } catch (error) {
        if (Number(error.code) !== 4902 || requiredChainId !== 31337n) throw error
        await window.ethereum.request({
          method: 'wallet_addEthereumChain',
          params: [{
            chainId: chainIdHex,
            chainName: 'Hardhat Local',
            nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
            rpcUrls: ['http://127.0.0.1:8545'],
          }],
        })
        await window.ethereum.request({
          method: 'wallet_switchEthereumChain',
          params: [{ chainId: chainIdHex }],
        })
      }
      provider = new BrowserProvider(window.ethereum)
      network = await provider.getNetwork()
    }
    if (network.chainId !== requiredChainId) throw new Error('Ví chưa chuyển sang đúng mạng blockchain.')

    const signer = await provider.getSigner()
    if (getAddress(await signer.getAddress()) !== getAddress(transaction.from)) {
      throw new Error('Tài khoản đang chọn trong ví không khớp với ví đã đăng nhập.')
    }
    const response = await signer.sendTransaction({
      to: transaction.to,
      data: transaction.data,
      value: BigInt(transaction.value),
      chainId: requiredChainId,
    })
    setNotice({ type: 'pending', text: `Đang chờ xác nhận giao dịch ${response.hash}…` })
    const receipt = await response.wait()
    if (receipt.status !== 1) throw new Error(`Giao dịch thất bại: ${response.hash}`)
    if (onConfirmedReceipt) await onConfirmedReceipt(result, response.hash)
    await refreshHealth()
    const updatedIdentity = await apiRequest('/auth/me', { token })
    setIdentity(updatedIdentity)
    return response.hash
  }

  const findCertificate = async event => {
    event.preventDefault()
    const id = certificateId.trim()
    if (!id) throw new Error('Vui lòng nhập mã chứng chỉ.')
    const hash = certificateHash.trim()
    const result = hash
      ? await apiRequest('/certificate/verify', {
        method: 'POST',
        body: { certificateId: id, certificateHash: hash },
      })
      : await apiRequest(`/certificate/${encodeURIComponent(id)}`)
    setCertificate(result)
  }

  const findStudentHistory = async (event, offset = 0) => {
    event?.preventDefault()
    if (!studentAddress.trim()) throw new Error('Vui lòng nhập địa chỉ ví sinh viên.')
    const result = await apiRequest(`/student/${encodeURIComponent(studentAddress.trim())}/certificates?offset=${offset}&limit=10`)
    setStudentHistory(result)
    setHistoryOffset(offset)
  }

  const submitOrganizationRegistration = async event => {
    event.preventDefault()
    const profile = {
      contactEmail: organizationForm.contactEmail.trim(),
      organizationType: organizationForm.organizationType,
    }
    const saveProfile = () => apiRequest('/institution/profile', {
      method: 'POST',
      body: profile,
      token,
    })
    const complete = hash => {
      setOrganizationTransactionHash('')
      setOrganizationForm({ name: '', contactEmail: '', organizationType: '' })
      setAuthScreen('home')
      setNotice({
        type: 'success',
        text: hash
          ? `Đã gửi yêu cầu đăng ký tổ chức. Giao dịch: ${hash}`
          : 'Đã lưu thông tin liên hệ của tổ chức.',
      })
    }

    if (organizationTransactionHash || hasRole('INSTITUTION')) {
      await saveProfile()
      complete(organizationTransactionHash)
      return
    }

    const hash = await sendPreparedTransaction('/institution/register', { name: organizationForm.name.trim() }, async (_prepared, transactionHash) => {
      setOrganizationTransactionHash(transactionHash)
      await saveProfile()
    })
    complete(hash)
  }

  const verifyInstitution = async address => {
    const hash = await sendPreparedTransaction(`/institution/${encodeURIComponent(address)}/verify`, {})
    setNotice({ type: 'success', text: `Đã xác minh tổ chức. Giao dịch: ${hash}` })
  }

  const revokeInstitutionVerification = async address => {
    const hash = await sendPreparedTransaction(`/institution/${encodeURIComponent(address)}/revoke-verification`, {})
    setNotice({ type: 'success', text: `Đã gỡ quyền cấp chứng chỉ của tổ chức ${address}. Giao dịch: ${hash}` })
  }

  const issueCertificate = async event => {
    event.preventDefault()
    const body = {
      studentName: issueForm.studentName.trim(),
      courseTitle: issueForm.courseTitle.trim(),
      expiryDays: Number(issueForm.expiryDays),
    }
    let certificateId = ''
    const hash = issueForm.recipientType === 'userId'
      ? await sendPreparedTransaction('/certificate/issue-by-user-id', {
        ...body,
        userId: issueForm.userId.trim(),
      }, async (prepared, transactionHash) => {
        try {
          const result = await apiRequest('/certificate/issue-by-user-id/confirm', {
            method: 'POST',
            token,
            body: { draftId: prepared.draftId, transactionHash },
          })
          certificateId = result.certificateId
        } catch {
          throw new Error(`Giao dịch ${transactionHash} đã thành công nhưng chưa lưu dữ liệu chứng chỉ. Mã bản nháp: ${prepared.draftId}.`)
        }
      })
      : await sendPreparedTransaction('/certificate/issue', {
        ...body,
        studentAddress: issueForm.studentAddress.trim(),
      })
    setIssueForm({ recipientType: 'wallet', studentAddress: '', userId: '', studentName: '', courseTitle: '', expiryDays: '0' })
    setIssuedCertificatesOffset(0)
    setIssuedCertificatesRefreshKey(current => current + 1)
    setSelectedIssuedCertificate(null)
    setNotice({
      type: 'success',
      text: `Đã cấp chứng chỉ${certificateId ? ` #${certificateId} cho ${issueForm.userId}` : ''}. Giao dịch: ${hash}`,
    })
  }

  const revokeCertificate = async event => {
    event.preventDefault()
    const id = revokeId.trim()
    const hash = await sendPreparedTransaction(`/certificate/${encodeURIComponent(id)}/revoke`, {})
    setRevokeId('')
    setNotice({ type: 'success', text: `Đã gửi yêu cầu thu hồi chứng chỉ. Giao dịch: ${hash}` })
  }

  const openCertificateFromNotification = async id => {
    const result = authType === 'email'
      ? (await apiRequest('/account/certificates', { token })).certificates.find(item => item.id === String(id))
      : await apiRequest(`/certificate/${encodeURIComponent(id)}`)
    if (!result) throw new Error('Không tìm thấy chứng chỉ trong tài khoản này.')
    setCertificateId(id)
    setCertificateHash('')
    setCertificate(result)
    document.getElementById(isRegularUser ? 'chung-chi-cua-toi' : 'tra-cuu')?.scrollIntoView({ behavior: 'smooth' })
  }
  const myCertificateResult = myCertificates?.token === token ? myCertificates.data : null
  const myCertificateError = myCertificates?.token === token ? myCertificates.error : null
  const myCertificatesLoading = !myCertificateResult && !myCertificateError
    || (identity?.authType === 'wallet' && myCertificateResult?.offset !== myCertificatesOffset)
  const issuedCertificateResult = issuedCertificates?.token === token ? issuedCertificates.data : null
  const issuedCertificateError = issuedCertificates?.token === token ? issuedCertificates.error : null
  const issuedCertificatesLoading = !issuedCertificateResult && !issuedCertificateError
  const issuedSearchResult = issuedSearchResults?.token === token ? issuedSearchResults.data : null
  const issuedSearchError = issuedSearchResults?.token === token ? issuedSearchResults.error : null
  const issuedSearchLoading = Boolean(issuedRecipientFilter) && !issuedSearchResult && !issuedSearchError

  return (
    <div className={`app-shell${!identity && authScreen === 'home' ? ' app-shell-guest-home' : ''}`}>
      <header className={`topbar${hasRole('ADMIN') ? ' topbar-admin' : ''}${!identity ? ' topbar-guest' : ''}`}>
        <a
          className="brand"
          href="#"
          onClick={event => { event.preventDefault(); setAuthScreen('home') }}
          aria-label={hasRole('ADMIN') ? 'SertyV trang chủ, quản trị viên' : 'SertyV trang chủ'}
        >
          <span className="brand-mark">S</span>
          <span>Serty<span className="brand-accent">V</span></span>
          {hasRole('ADMIN') && <span className="brand-admin-badge">ADMIN</span>}
        </a>
        <div className="topbar-actions">
          {identity && (
            <span className={`network-indicator ${health ? 'is-online' : 'is-offline'}`}>
              <i />
              {health ? `Chain ${health.chainId}` : 'Backend chưa kết nối'}
            </span>
          )}
          {identity && <NotificationCenter token={token} authType={authType} onOpenCertificate={openCertificateFromNotification} />}
          {identity ? (
            <div className="account-actions">
              <span className="account-chip" title={identity.authType === 'email' ? identity.userId : identity.address}>
                <span className="account-dot" />
                {identity.authType === 'email' ? identity.userId : `${identity.address.slice(0, 6)}…${identity.address.slice(-4)}`}
              </span>
              <button className="button button-outline button-small" disabled={busy === 'logout'} onClick={() => runAction('logout', logout)}>
                Đăng xuất
              </button>
            </div>
          ) : authScreen === 'home' ? (
            <div className="account-actions">
              <button className="button button-outline button-small" onClick={() => setAuthScreen('user-login')}>
                <span className="topbar-action-full">Đăng nhập người dùng</span>
                <span className="topbar-action-short">Người dùng</span>
              </button>
              <button className="button button-outline button-small" disabled={busy === 'organization-login'} onClick={() => runAction('organization-login', () => login({ requireInstitution: true, successMessage: 'Đăng nhập tổ chức thành công.' }))}>
                {busy === 'organization-login'
                  ? 'Đang kết nối…'
                  : <><span className="topbar-action-full">Đăng nhập tổ chức</span><span className="topbar-action-short">Tổ chức</span></>}
              </button>
              <button className="button button-primary button-small" onClick={() => setAuthScreen('register')}>Đăng ký</button>
            </div>
          ) : (
            <button className="button button-outline button-small" type="button" onClick={() => setAuthScreen('home')}>Trang chủ</button>
          )}
        </div>
      </header>

      <main>
        {notice && (
          <div className={`notice notice-${notice.type}`} role="status">
            <span>{notice.text}</span>
            <button aria-label="Đóng thông báo" onClick={() => setNotice(null)}>×</button>
          </div>
        )}
        {authScreen !== 'home' ? (
          <AuthenticationInterface
            screen={authScreen}
            setScreen={setAuthScreen}
            onWalletLogin={() => runAction('login', login)}
            onOrganizationConnect={() => runAction('organization-connect', () => login({
              nextScreen: 'organization-register',
              successMessage: 'Đã xác thực ví. Hoàn tất thông tin tổ chức.',
            }))}
            onEmailAuthenticated={result => loginWithEmail(result, authScreen === 'email-register')}
            onEmailLegacyRegistration={email => {
              setEmailDraft(email)
              setAuthScreen('email-register')
            }}
            emailDraft={emailDraft}
            identity={identity}
            organizationForm={organizationForm}
            setOrganizationForm={setOrganizationForm}
            organizationTransactionHash={organizationTransactionHash}
            onOrganizationSubmit={event => runAction('organization-register', () => submitOrganizationRegistration(event))}
            busy={busy}
          />
        ) : hasRole('ADMIN') ? (
          <AdminOrganizationDashboard
            token={token}
            busy={busy}
            runAction={runAction}
            verifyInstitution={verifyInstitution}
            revokeInstitutionVerification={revokeInstitutionVerification}
          />
        ) : (
          <>
        <section className="hero">
          <div className="hero-copy">
            <span className="eyebrow hero-eyebrow"><span className="hero-sparkle">✳</span> CHỨNG CHỈ TRÊN BLOCKCHAIN</span>
            <h1>Chứng thực thành tựu.<br /><span>Minh bạch theo thời gian.</span></h1>
            <p>Tra cứu, xác minh và quản lý chứng chỉ học tập trên blockchain — an toàn, dễ dàng và luôn có thể kiểm chứng.</p>
            <div className="hero-actions">
              {identity && <a className="button button-primary" href={isRegularUser ? '#chung-chi-cua-toi' : '#tra-cuu'}>{isRegularUser ? 'Chứng chỉ của tôi' : 'Tra cứu chứng chỉ'} <span aria-hidden="true">↗</span></a>}
              {!identity && (
                <button className="button button-text" onClick={() => setAuthScreen('user-login')}>
                  Đăng nhập người dùng <span aria-hidden="true">→</span>
                </button>
              )}
            </div>
          </div>
          <div className="hero-art" aria-hidden="true">
            <div className="orbit orbit-one" />
            <div className="orbit orbit-two" />
            <div className="certificate-illustration">
              <div className="certificate-seal">✓</div>
              <div className="cert-lines cert-line-long" />
              <div className="cert-lines cert-line-medium" />
              <div className="cert-lines cert-line-short" />
              <div className="cert-ribbon">ĐÃ XÁC THỰC</div>
            </div>
            <span className="art-sparkle sparkle-one">✦</span>
            <span className="art-sparkle sparkle-two">✧</span>
            <span className="art-dot dot-one" />
            <span className="art-dot dot-two" />
          </div>
        </section>

        {healthError && (
          <div className="backend-warning">
            Không thể kết nối backend tại {API_BASE}. {healthError}
          </div>
        )}

        <section className="overview" aria-label="Trạng thái dịch vụ">
          <div className="overview-item">
            <span className="overview-icon icon-purple">⌁</span>
            <div><span className="overview-label">Mạng blockchain</span><strong>{health ? `Chain ID ${health.chainId}` : 'Chưa kết nối'}</strong></div>
          </div>
          <div className="overview-item">
            <span className="overview-icon icon-peach">▤</span>
            <div><span className="overview-label">Chứng chỉ đã cấp</span><strong>{health ? health.certificateCount : '—'}</strong></div>
          </div>
          <div className="overview-item">
            <span className="overview-icon icon-green">◉</span>
            <div><span className="overview-label">Trạng thái backend</span><strong>{health ? 'Đang hoạt động' : 'Không khả dụng'}</strong></div>
          </div>
          <button className="refresh-button" onClick={() => runAction('health', refreshHealth)} disabled={busy === 'health'} aria-label="Làm mới trạng thái">
            ↻
          </button>
        </section>

        {identity && (
          <section className="session-panel">
            <div>
              <span className="eyebrow">PHIÊN ĐĂNG NHẬP</span>
              <strong>{identity.authType === 'email' ? identity.userId : identity.address}</strong>
            </div>
            <div className="role-list">
              {identity.roles.map(role => <span className="role-chip" key={role}>{role}</span>)}
            </div>
            {identity.authType === 'wallet' && !walletAddress && <span className="session-hint">Ví chưa kết nối trong trình duyệt. <button className="text-button" onClick={() => runAction('connect', connectWallet)}>Kết nối ví</button></span>}
          </section>
        )}

        {identity && isInstitution && <section className="section-block" id="tra-cuu">
          <div className="content-grid">
            <Card eyebrow="LỊCH SỬ CẤP" title="Chứng chỉ đã cấp" description="Danh sách chứng chỉ do tổ chức này phát hành." className="card-wide">
              {issuedCertificateError ? <p className="inline-error">{issuedCertificateError}</p> : issuedCertificatesLoading ? (
                <p className="empty-state">Đang tải chứng chỉ…</p>
              ) : (
                <>
                  {issuedCertificateResult.syncing && <p className="notification-sync">Đang đồng bộ lịch sử blockchain…</p>}
                  {issuedCertificateResult.certificates.length === 0 ? (
                    <p className="empty-state">Tổ chức chưa cấp chứng chỉ nào.</p>
                  ) : (
                    <div className="history-list">
                      {issuedCertificateResult.certificates.map(item => (
                        <button className="history-item" key={item.id} onClick={() => setSelectedIssuedCertificate(item)}>
                          <span className="history-number">#{item.id}</span>
                          <span className="history-main">
                            <strong>{item.courseTitle}</strong>
                            <small>{item.studentName} · {item.studentId || item.studentAddress}</small>
                          </span>
                          <span className={`status-pill status-${(item.status || '').toLowerCase()}`}>{item.status}</span>
                          <span className="history-arrow">↗</span>
                        </button>
                      ))}
                    </div>
                  )}
                  {issuedCertificateResult.total > issuedCertificateResult.limit && (
                    <div className="pagination">
                      <button
                        className="button button-outline button-small"
                        disabled={issuedCertificatesLoading || issuedCertificatesOffset === 0}
                        onClick={() => setIssuedCertificatesOffset(Math.max(0, issuedCertificatesOffset - issuedCertificateResult.limit))}
                      >Trước</button>
                      <span>{issuedCertificateResult.offset + 1}–{Math.min(issuedCertificateResult.offset + issuedCertificateResult.limit, issuedCertificateResult.total)} / {issuedCertificateResult.total}</span>
                      <button
                        className="button button-outline button-small"
                        disabled={issuedCertificatesLoading || issuedCertificateResult.offset + issuedCertificateResult.limit >= issuedCertificateResult.total}
                        onClick={() => setIssuedCertificatesOffset(issuedCertificatesOffset + issuedCertificateResult.limit)}
                      >Tiếp</button>
                    </div>
                  )}
                  {selectedIssuedCertificate && <CertificateDetails certificate={selectedIssuedCertificate} />}
                </>
              )}
            </Card>
            <Card eyebrow="TRA CỨU" title="Tra cứu chứng chỉ đã cấp" description="Tìm chứng chỉ theo địa chỉ ví hoặc ID người dùng của người nhận." className="card-wide">
              <form className="form-inline" onSubmit={event => {
                event.preventDefault()
                setIssuedCertificatesOffset(0)
                setIssuedSearchOffset(0)
                setIssuedRecipientFilter(issuedRecipientQuery.trim())
                setIssuedSearchResults(null)
                setSelectedSearchCertificate(null)
                setIssuedCertificatesRefreshKey(current => current + 1)
              }}>
                <Field
                  label="Địa chỉ ví hoặc ID người dùng"
                  placeholder="0x… hoặc SV-…"
                  value={issuedRecipientQuery}
                  onChange={event => setIssuedRecipientQuery(event.target.value)}
                  maxLength={64}
                />
                <button className="button button-secondary" type="submit">Tra cứu</button>
                {(issuedRecipientFilter || issuedRecipientQuery) && (
                  <button
                    className="button button-outline"
                    type="button"
                    onClick={() => {
                      setIssuedRecipientQuery('')
                      setIssuedRecipientFilter('')
                      setIssuedSearchOffset(0)
                      setIssuedSearchResults(null)
                      setSelectedSearchCertificate(null)
                    }}
                  >Xóa</button>
                )}
              </form>
              {issuedRecipientFilter && (
                issuedSearchError ? <p className="inline-error">{issuedSearchError}</p> : issuedSearchLoading ? (
                  <p className="empty-state">Đang tra cứu chứng chỉ…</p>
                ) : (
                  <>
                    {issuedSearchResult.syncing && <p className="notification-sync">Đang đồng bộ lịch sử blockchain…</p>}
                    {issuedSearchResult.certificates.length === 0 ? (
                      <p className="empty-state">Không tìm thấy chứng chỉ đã cấp cho thông tin này.</p>
                    ) : (
                      <div className="history-list">
                        {issuedSearchResult.certificates.map(item => (
                          <button className="history-item" key={item.id} onClick={() => setSelectedSearchCertificate(item)}>
                            <span className="history-number">#{item.id}</span>
                            <span className="history-main">
                              <strong>{item.courseTitle}</strong>
                              <small>{item.studentName} · {item.studentId || item.studentAddress}</small>
                            </span>
                            <span className={`status-pill status-${(item.status || '').toLowerCase()}`}>{item.status}</span>
                            <span className="history-arrow">↗</span>
                          </button>
                        ))}
                      </div>
                    )}
                    {issuedSearchResult.total > issuedSearchResult.limit && (
                      <div className="pagination">
                        <button
                          className="button button-outline button-small"
                          disabled={issuedSearchOffset === 0}
                          onClick={() => setIssuedSearchOffset(Math.max(0, issuedSearchOffset - issuedSearchResult.limit))}
                        >Trước</button>
                        <span>{issuedSearchResult.offset + 1}–{Math.min(issuedSearchResult.offset + issuedSearchResult.limit, issuedSearchResult.total)} / {issuedSearchResult.total}</span>
                        <button
                          className="button button-outline button-small"
                          disabled={issuedSearchOffset + issuedSearchResult.limit >= issuedSearchResult.total}
                          onClick={() => setIssuedSearchOffset(issuedSearchOffset + issuedSearchResult.limit)}
                        >Tiếp</button>
                      </div>
                    )}
                    {selectedSearchCertificate && <CertificateDetails certificate={selectedSearchCertificate} />}
                  </>
                )
              )}
            </Card>
          </div>
        </section>}

        {identity && !isRegularUser && !isInstitution && <section className="section-block" id="tra-cuu">
          <div className="section-heading">
            <div><span className="eyebrow">KHÁM PHÁ DỮ LIỆU</span><h2>Tra cứu & xác minh</h2></div>
            <p>Trạng thái được đối chiếu với blockchain; hồ sơ ID email được giữ ngoài chuỗi.</p>
          </div>
          <div className="content-grid">
            <Card eyebrow="CHỨNG CHỈ" title="Tra cứu chứng chỉ" description="Nhập mã để xem thông tin và trạng thái chứng chỉ.">
              <form className="form-stack" onSubmit={event => runAction('certificate', () => findCertificate(event))}>
                <Field label="Mã chứng chỉ" placeholder="Ví dụ: 1" value={certificateId} onChange={event => setCertificateId(event.target.value)} inputMode="numeric" required />
                <Field label="Hash cần đối chiếu (không bắt buộc)" placeholder="0x…" value={certificateHash} onChange={event => setCertificateHash(event.target.value)} />
                <button className="button button-primary" disabled={busy === 'certificate'}>{busy === 'certificate' ? 'Đang tra cứu…' : 'Tra cứu chứng chỉ'}</button>
              </form>
              <CertificateDetails certificate={certificate} />
            </Card>

            <Card eyebrow="LỊCH SỬ" title="Chứng chỉ theo sinh viên" description="Xem các chứng chỉ đã cấp cho địa chỉ ví sinh viên." className="card-wide">
              <form className="form-inline" onSubmit={event => runAction('student-history', () => findStudentHistory(event))}>
                <Field label="Địa chỉ ví sinh viên" placeholder="0x…" value={studentAddress} onChange={event => setStudentAddress(event.target.value)} required />
                <button className="button button-secondary" disabled={busy === 'student-history'}>{busy === 'student-history' ? 'Đang tải…' : 'Xem lịch sử'}</button>
              </form>
              {studentHistory && (
                <div className="history-results">
                  <div className="result-title">
                    <strong>{studentHistory.total} chứng chỉ</strong>
                    <span className="muted">{studentHistory.address}</span>
                  </div>
                  {studentHistory.certificates.length === 0 ? <p className="empty-state">Chưa tìm thấy chứng chỉ nào.</p> : (
                    <div className="history-list">
                      {studentHistory.certificates.map(item => (
                        <button className="history-item" key={item.id} onClick={() => { setCertificateId(item.id); setCertificateHash(''); setCertificate(item) }}>
                          <span className="history-number">#{item.id}</span>
                          <span className="history-main"><strong>{item.courseTitle}</strong><small>{item.issuerName || item.issuerAddress}</small></span>
                          <span className={`status-pill status-${(item.status || '').toLowerCase()}`}>{item.status}</span>
                          <span className="history-arrow">↗</span>
                        </button>
                      ))}
                    </div>
                  )}
                  {studentHistory.total > studentHistory.limit && (
                    <div className="pagination">
                      <button className="button button-outline button-small" disabled={historyOffset === 0 || busy === 'student-history'} onClick={() => runAction('student-history', () => findStudentHistory(null, Math.max(0, historyOffset - studentHistory.limit)))}>Trước</button>
                      <span>{historyOffset + 1}–{Math.min(historyOffset + studentHistory.limit, studentHistory.total)} / {studentHistory.total}</span>
                      <button className="button button-outline button-small" disabled={historyOffset + studentHistory.limit >= studentHistory.total || busy === 'student-history'} onClick={() => runAction('student-history', () => findStudentHistory(null, historyOffset + studentHistory.limit))}>Tiếp</button>
                    </div>
                  )}
                </div>
              )}
            </Card>
          </div>
        </section>}

        {isRegularUser && (
          <section className="section-block" id="chung-chi-cua-toi">
            <div className="section-heading">
              <div><span className="eyebrow">TÀI KHOẢN CỦA BẠN</span><h2>Chứng chỉ của tôi</h2></div>
              <p>{identity.authType === 'email' ? 'Danh sách chứng chỉ được liên kết riêng với ID người dùng của bạn.' : 'Danh sách chứng chỉ đã cấp cho ví đang đăng nhập.'}</p>
            </div>
            <div className="card">
              {myCertificateError ? <p className="inline-error">{myCertificateError}</p> : myCertificatesLoading ? (
                <p className="empty-state">Đang tải chứng chỉ…</p>
              ) : myCertificateResult.total === 0 ? (
                <p className="empty-state">{identity.authType === 'email' ? `Chưa có chứng chỉ nào được cấp cho ID ${identity.userId}.` : 'Chưa có chứng chỉ nào được cấp cho ví này.'}</p>
              ) : (
                <div className="history-list">
                  {myCertificateResult.certificates.map(item => (
                    <button className="history-item" key={item.id} onClick={() => setCertificate(item)}>
                      <span className="history-number">#{item.id}</span>
                      <span className="history-main"><strong>{item.courseTitle}</strong><small>{item.issuerName || item.issuerAddress}</small></span>
                      <span className={`status-pill status-${(item.status || '').toLowerCase()}`}>{item.status}</span>
                      <span className="history-arrow">↗</span>
                    </button>
                  ))}
                </div>
              )}
              {myCertificateResult?.limit && myCertificateResult.total > myCertificateResult.limit && (
                <div className="pagination">
                  <button
                    className="button button-outline button-small"
                    disabled={myCertificatesLoading || myCertificatesOffset === 0}
                    onClick={() => setMyCertificatesOffset(Math.max(0, myCertificatesOffset - myCertificateResult.limit))}
                  >Trước</button>
                  <span>{myCertificateResult.offset + 1}–{Math.min(myCertificateResult.offset + myCertificateResult.limit, myCertificateResult.total)} / {myCertificateResult.total}</span>
                  <button
                    className="button button-outline button-small"
                    disabled={myCertificatesLoading || myCertificateResult.offset + myCertificateResult.limit >= myCertificateResult.total}
                    onClick={() => setMyCertificatesOffset(myCertificatesOffset + myCertificateResult.limit)}
                  >Tiếp</button>
                </div>
              )}
              {certificate && <CertificateDetails certificate={certificate} />}
            </div>
          </section>
        )}

        {identity?.authType === 'wallet' && hasRole('VERIFIED_INSTITUTION') && <section className="section-block writing-section" id="quan-ly">
          <div className="section-heading">
            <div><span className="eyebrow">DÀNH CHO TỔ CHỨC</span><h2>Quản lý trên blockchain</h2></div>
            <p>Cần đăng nhập bằng ví. Bạn sẽ xác nhận và trả phí giao dịch trong ví.</p>
          </div>
          <div className="content-grid action-grid">
            <Card eyebrow="CẤP BẰNG" title="Cấp chứng chỉ mới" description="Chỉ ví của tổ chức đã xác minh mới có quyền cấp.">
              <form className="form-stack" onSubmit={event => runAction('issue', () => issueCertificate(event))}>
                <div className="recipient-switch" role="group" aria-label="Loại người nhận chứng chỉ">
                  <button type="button" className={issueForm.recipientType === 'wallet' ? 'is-selected' : ''} onClick={() => setIssueForm({ ...issueForm, recipientType: 'wallet' })}>Ví</button>
                  <button type="button" className={issueForm.recipientType === 'userId' ? 'is-selected' : ''} onClick={() => setIssueForm({ ...issueForm, recipientType: 'userId' })}>ID email</button>
                </div>
                {issueForm.recipientType === 'userId'
                  ? <Field label="ID người dùng" placeholder="SV-…" value={issueForm.userId} onChange={event => setIssueForm({ ...issueForm, userId: event.target.value.toUpperCase() })} required />
                  : <Field label="Địa chỉ ví sinh viên" placeholder="0x…" value={issueForm.studentAddress} onChange={event => setIssueForm({ ...issueForm, studentAddress: event.target.value })} required />}
                <Field label="Họ tên sinh viên" placeholder="Nguyễn Văn A" value={issueForm.studentName} onChange={event => setIssueForm({ ...issueForm, studentName: event.target.value })} maxLength={256} required />
                <Field label="Tên khóa học / chứng chỉ" placeholder="Blockchain cơ bản" value={issueForm.courseTitle} onChange={event => setIssueForm({ ...issueForm, courseTitle: event.target.value })} maxLength={256} required />
                <Field label="Thời hạn (ngày)" type="number" min="0" max="36500" step="1" hint="Nhập 0 nếu chứng chỉ không hết hạn." value={issueForm.expiryDays} onChange={event => setIssueForm({ ...issueForm, expiryDays: event.target.value })} required />
                {issueForm.recipientType === 'userId' && <p className="form-note">Email, ID và nội dung chứng chỉ được giữ trong SQLite; blockchain chỉ lưu commitment đã salt.</p>}
                <button className="button button-primary" disabled={!hasRole('VERIFIED_INSTITUTION') || busy === 'issue'}>{busy === 'issue' ? 'Đang xử lý…' : 'Cấp chứng chỉ'}</button>
                {identity && !hasRole('VERIFIED_INSTITUTION') && <p className="form-note">Ví hiện tại chưa có quyền cấp chứng chỉ (cần vai trò VERIFIED_INSTITUTION).</p>}
              </form>
            </Card>

            <Card eyebrow="THU HỒI" title="Thu hồi chứng chỉ" description="Quản trị viên hoặc tổ chức cấp ban đầu có thể thu hồi.">
              <form className="form-stack" onSubmit={event => runAction('revoke', () => revokeCertificate(event))}>
                <Field label="Mã chứng chỉ" placeholder="Ví dụ: 1" value={revokeId} onChange={event => setRevokeId(event.target.value)} inputMode="numeric" required />
                <p className="form-note">Thao tác thu hồi là không thể hoàn tác sau khi được ghi lên blockchain.</p>
                <button className="button button-danger" disabled={!identity || busy === 'revoke'}>{busy === 'revoke' ? 'Đang xử lý…' : 'Thu hồi chứng chỉ'}</button>
              </form>
            </Card>
          </div>
        </section>}
          </>
        )}

        {authScreen === 'home' && !hasRole('ADMIN') && (
          <footer className="footer">
            <a className="brand footer-brand" href="#"><span className="brand-mark">S</span><span>Serty<span className="brand-accent">V</span></span></a>
            <span>Chứng chỉ số minh bạch, xác thực trên blockchain.</span>
            <button className="footer-link" onClick={() => runAction('health', refreshHealth)}>{health ? 'Backend đang hoạt động' : 'Kiểm tra kết nối backend'} <span aria-hidden="true">↗</span></button>
          </footer>
        )}
      </main>
    </div>
  )
}

export default App
