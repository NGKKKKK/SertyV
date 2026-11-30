import { useCallback, useEffect, useState } from 'react'
import { BrowserProvider, getAddress } from 'ethers'
import './App.css'

const API_BASE = `${(import.meta.env.VITE_API_URL || 'http://localhost:3000').replace(/\/+$/, '')}/api`

async function apiRequest(path, { method = 'GET', body, token } = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const data = response.status === 204 ? null : await response.json().catch(() => null)
  if (!response.ok) {
    throw new Error(data?.error?.message || `Yêu cầu thất bại (${response.status})`)
  }
  return data
}

async function restoreSession(sessionToken, isActive, onSuccess, onFailure) {
  try {
    const data = await apiRequest('/auth/me', { token: sessionToken })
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
    ['Địa chỉ sinh viên', certificate.studentAddress],
    ['Đơn vị cấp', certificate.issuerName || certificate.issuerAddress],
    ['Khóa học', certificate.courseTitle],
    ['Ngày cấp', certificate.issueDateISO ? new Date(certificate.issueDateISO).toLocaleString('vi-VN') : '—'],
    ['Hạn sử dụng', certificate.neverExpires ? 'Không thời hạn' : certificate.expiryDateISO ? new Date(certificate.expiryDateISO).toLocaleString('vi-VN') : '—'],
    ['Hash on-chain', certificate.certificateHash],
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
      {typeof certificate.hashMatches === 'boolean' && (
        <p className={certificate.hashMatches ? 'inline-success' : 'inline-error'}>
          {certificate.hashMatches ? 'Hash khớp với dữ liệu trên blockchain.' : 'Hash không khớp với dữ liệu trên blockchain.'}
        </p>
      )}
    </div>
  )
}

function App() {
  const [token, setToken] = useState(() => sessionStorage.getItem('sertyv.sessionToken') || '')
  const [identity, setIdentity] = useState(null)
  const [walletAddress, setWalletAddress] = useState('')
  const [health, setHealth] = useState(null)
  const [healthError, setHealthError] = useState('')
  const [notice, setNotice] = useState(null)
  const [busy, setBusy] = useState('')

  const [certificateId, setCertificateId] = useState('')
  const [certificateHash, setCertificateHash] = useState('')
  const [certificate, setCertificate] = useState(null)
  const [institutionAddress, setInstitutionAddress] = useState('')
  const [institution, setInstitution] = useState(null)
  const [studentAddress, setStudentAddress] = useState('')
  const [studentHistory, setStudentHistory] = useState(null)
  const [historyOffset, setHistoryOffset] = useState(0)
  const [institutionName, setInstitutionName] = useState('')
  const [verifyAddress, setVerifyAddress] = useState('')
  const [issueForm, setIssueForm] = useState({
    studentAddress: '',
    studentName: '',
    courseTitle: '',
    expiryDays: '0',
  })
  const [revokeId, setRevokeId] = useState('')

  const refreshHealth = useCallback(async () => {
    try {
      const data = await apiRequest('/health')
      setHealth(data)
      setHealthError('')
    } catch (error) {
      setHealth(null)
      setHealthError(error.message)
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
    restoreSession(token, () => active, setIdentity, () => {
      sessionStorage.removeItem('sertyv.sessionToken')
      setToken('')
    })
    return () => { active = false }
  }, [token])

  useEffect(() => {
    if (!window.ethereum) return undefined
    const handleAccountsChanged = accounts => {
      const nextAddress = accounts[0] || ''
      setWalletAddress(nextAddress)
      if (!nextAddress || (identity && nextAddress.toLowerCase() !== identity.address.toLowerCase())) {
        sessionStorage.removeItem('sertyv.sessionToken')
        setToken('')
        setIdentity(null)
      }
    }
    window.ethereum.on?.('accountsChanged', handleAccountsChanged)
    return () => window.ethereum.removeListener?.('accountsChanged', handleAccountsChanged)
  }, [identity])

  const runAction = async (key, action) => {
    setBusy(key)
    setNotice(null)
    try {
      await action()
    } catch (error) {
      setNotice({ type: 'error', text: error.message || 'Đã xảy ra lỗi.' })
    } finally {
      setBusy('')
    }
  }

  const connectWallet = async () => {
    if (!window.ethereum) throw new Error('Không tìm thấy ví EVM. Hãy cài MetaMask hoặc ví tương thích.')
    const provider = new BrowserProvider(window.ethereum)
    const accounts = await provider.send('eth_requestAccounts', [])
    if (!accounts.length) throw new Error('Ví chưa chọn tài khoản.')
    setWalletAddress(getAddress(accounts[0]))
    setNotice({ type: 'success', text: 'Đã kết nối ví. Hãy đăng nhập để sử dụng các chức năng ghi.' })
  }

  const login = async () => {
    if (!window.ethereum) throw new Error('Không tìm thấy ví EVM. Hãy cài MetaMask hoặc ví tương thích.')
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
    sessionStorage.setItem('sertyv.sessionToken', sessionToken)
    setWalletAddress(getAddress(address))
    setIdentity(user)
    setToken(sessionToken)
    setNotice({ type: 'success', text: 'Đăng nhập thành công.' })
  }

  const logout = async () => {
    if (token) {
      try {
        await apiRequest('/auth/logout', { method: 'POST', token })
      } finally {
        sessionStorage.removeItem('sertyv.sessionToken')
        setToken('')
        setIdentity(null)
      }
    }
  }

  const sendPreparedTransaction = async (path, body) => {
    if (!token) throw new Error('Hãy đăng nhập bằng ví trước.')
    if (!window.ethereum) throw new Error('Không tìm thấy ví EVM.')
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

  const findInstitution = async event => {
    event.preventDefault()
    if (!institutionAddress.trim()) throw new Error('Vui lòng nhập địa chỉ ví tổ chức.')
    setInstitution(await apiRequest(`/institution/${encodeURIComponent(institutionAddress.trim())}`))
  }

  const findStudentHistory = async (event, offset = 0) => {
    event?.preventDefault()
    if (!studentAddress.trim()) throw new Error('Vui lòng nhập địa chỉ ví sinh viên.')
    const result = await apiRequest(`/student/${encodeURIComponent(studentAddress.trim())}/certificates?offset=${offset}&limit=10`)
    setStudentHistory(result)
    setHistoryOffset(offset)
  }

  const registerInstitution = async event => {
    event.preventDefault()
    const hash = await sendPreparedTransaction('/institution/register', { name: institutionName.trim() })
    setInstitutionName('')
    setNotice({ type: 'success', text: `Đã đăng ký tổ chức. Giao dịch: ${hash}` })
  }

  const verifyInstitution = async event => {
    event.preventDefault()
    const hash = await sendPreparedTransaction(`/institution/${encodeURIComponent(verifyAddress.trim())}/verify`, {})
    setVerifyAddress('')
    setNotice({ type: 'success', text: `Đã xác minh tổ chức. Giao dịch: ${hash}` })
  }

  const issueCertificate = async event => {
    event.preventDefault()
    const hash = await sendPreparedTransaction('/certificate/issue', {
      ...issueForm,
      expiryDays: Number(issueForm.expiryDays),
    })
    setIssueForm({ studentAddress: '', studentName: '', courseTitle: '', expiryDays: '0' })
    setNotice({ type: 'success', text: `Đã cấp chứng chỉ. Giao dịch: ${hash}` })
  }

  const revokeCertificate = async event => {
    event.preventDefault()
    const id = revokeId.trim()
    const hash = await sendPreparedTransaction(`/certificate/${encodeURIComponent(id)}/revoke`, {})
    setRevokeId('')
    setNotice({ type: 'success', text: `Đã gửi yêu cầu thu hồi chứng chỉ. Giao dịch: ${hash}` })
  }

  const hasRole = role => identity?.roles?.includes(role)

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#" aria-label="SertyV trang chủ">
          <span className="brand-mark">S</span>
          <span>Serty<span className="brand-accent">V</span></span>
        </a>
        <div className="topbar-actions">
          <span className={`network-indicator ${health ? 'is-online' : 'is-offline'}`}>
            <i />
            {health ? `Chain ${health.chainId}` : 'Backend chưa kết nối'}
          </span>
          {identity ? (
            <div className="account-actions">
              <span className="account-chip" title={identity.address}>
                <span className="account-dot" />
                {`${identity.address.slice(0, 6)}…${identity.address.slice(-4)}`}
              </span>
              <button className="button button-outline button-small" disabled={busy === 'logout'} onClick={() => runAction('logout', logout)}>
                Đăng xuất
              </button>
            </div>
          ) : (
            <button className="button button-primary button-small" disabled={busy === 'login'} onClick={() => runAction('login', login)}>
              {busy === 'login' ? 'Đang đăng nhập…' : 'Đăng nhập ví'}
            </button>
          )}
        </div>
      </header>

      <main>
        <section className="hero">
          <div className="hero-copy">
            <span className="eyebrow hero-eyebrow"><span className="hero-sparkle">✳</span> CHỨNG CHỈ TRÊN BLOCKCHAIN</span>
            <h1>Chứng thực thành tựu.<br /><span>Minh bạch theo thời gian.</span></h1>
            <p>Tra cứu, xác minh và quản lý chứng chỉ học tập trên blockchain — an toàn, dễ dàng và luôn có thể kiểm chứng.</p>
            <div className="hero-actions">
              <a className="button button-primary" href="#tra-cuu">Tra cứu chứng chỉ <span aria-hidden="true">↗</span></a>
              {!identity && (
                <button className="button button-text" onClick={() => runAction('connect', connectWallet)}>
                  Kết nối ví <span aria-hidden="true">→</span>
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

        {notice && (
          <div className={`notice notice-${notice.type}`} role="status">
            <span>{notice.text}</span>
            <button aria-label="Đóng thông báo" onClick={() => setNotice(null)}>×</button>
          </div>
        )}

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
              <strong>{identity.address}</strong>
            </div>
            <div className="role-list">
              {identity.roles.map(role => <span className="role-chip" key={role}>{role}</span>)}
            </div>
            {!walletAddress && <span className="session-hint">Ví chưa kết nối trong trình duyệt. <button className="text-button" onClick={() => runAction('connect', connectWallet)}>Kết nối ví</button></span>}
          </section>
        )}

        <section className="section-block" id="tra-cuu">
          <div className="section-heading">
            <div><span className="eyebrow">KHÁM PHÁ DỮ LIỆU</span><h2>Tra cứu & xác minh</h2></div>
            <p>Dữ liệu được đọc trực tiếp từ blockchain thông qua backend.</p>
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

            <Card eyebrow="TỔ CHỨC" title="Tra cứu đơn vị cấp" description="Kiểm tra tên, trạng thái xác minh và ngày đăng ký của tổ chức.">
              <form className="form-stack" onSubmit={event => runAction('institution-read', () => findInstitution(event))}>
                <Field label="Địa chỉ ví tổ chức" placeholder="0x…" value={institutionAddress} onChange={event => setInstitutionAddress(event.target.value)} required />
                <button className="button button-secondary" disabled={busy === 'institution-read'}>{busy === 'institution-read' ? 'Đang tra cứu…' : 'Tra cứu tổ chức'}</button>
              </form>
              {institution && (
                <div className="result-panel">
                  <div className="result-title"><strong>{institution.name}</strong><span className={`status-pill ${institution.isVerified ? 'status-valid' : 'status-pending'}`}>{institution.isVerified ? 'ĐÃ XÁC MINH' : 'CHỜ XÁC MINH'}</span></div>
                  <dl className="detail-list">
                    <div className="detail-row"><dt>Địa chỉ</dt><dd title={institution.address}>{institution.address}</dd></div>
                    <div className="detail-row"><dt>Ngày đăng ký</dt><dd>{institution.dateRegisteredISO ? new Date(institution.dateRegisteredISO).toLocaleDateString('vi-VN') : '—'}</dd></div>
                  </dl>
                </div>
              )}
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
        </section>

        <section className="section-block writing-section" id="quan-ly">
          <div className="section-heading">
            <div><span className="eyebrow">DÀNH CHO TỔ CHỨC & QUẢN TRỊ</span><h2>Quản lý trên blockchain</h2></div>
            <p>Cần đăng nhập bằng ví. Bạn sẽ xác nhận và trả phí giao dịch trong ví.</p>
          </div>
          {!identity && <div className="login-prompt"><span>◈</span><p><strong>Đăng nhập để tiếp tục</strong><br />Kết nối ví và ký thông điệp đăng nhập an toàn — không yêu cầu private key.</p><button className="button button-primary" onClick={() => runAction('login', login)} disabled={busy === 'login'}>Đăng nhập ví</button></div>}
          <div className="content-grid action-grid">
            <Card eyebrow="TỔ CHỨC" title="Đăng ký tổ chức" description="Đăng ký tổ chức bằng ví đang đăng nhập.">
              <form className="form-stack" onSubmit={event => runAction('register', () => registerInstitution(event))}>
                <Field label="Tên tổ chức" placeholder="Tên trường / đơn vị" value={institutionName} onChange={event => setInstitutionName(event.target.value)} maxLength={256} required />
                <p className="form-note">Sau khi giao dịch thành công, quản trị viên cần xác minh tổ chức trước khi cấp chứng chỉ.</p>
                <button className="button button-primary" disabled={!identity || busy === 'register'}>{busy === 'register' ? 'Đang xử lý…' : 'Đăng ký tổ chức'}</button>
              </form>
            </Card>

            <Card eyebrow="CẤP BẰNG" title="Cấp chứng chỉ mới" description="Chỉ ví của tổ chức đã xác minh mới có quyền cấp.">
              <form className="form-stack" onSubmit={event => runAction('issue', () => issueCertificate(event))}>
                <Field label="Địa chỉ ví sinh viên" placeholder="0x…" value={issueForm.studentAddress} onChange={event => setIssueForm({ ...issueForm, studentAddress: event.target.value })} required />
                <Field label="Họ tên sinh viên" placeholder="Nguyễn Văn A" value={issueForm.studentName} onChange={event => setIssueForm({ ...issueForm, studentName: event.target.value })} maxLength={256} required />
                <Field label="Tên khóa học / chứng chỉ" placeholder="Blockchain cơ bản" value={issueForm.courseTitle} onChange={event => setIssueForm({ ...issueForm, courseTitle: event.target.value })} maxLength={256} required />
                <Field label="Thời hạn (ngày)" type="number" min="0" max="36500" step="1" hint="Nhập 0 nếu chứng chỉ không hết hạn." value={issueForm.expiryDays} onChange={event => setIssueForm({ ...issueForm, expiryDays: event.target.value })} required />
                <button className="button button-primary" disabled={!hasRole('VERIFIED_INSTITUTION') || busy === 'issue'}>{busy === 'issue' ? 'Đang xử lý…' : 'Cấp chứng chỉ'}</button>
                {identity && !hasRole('VERIFIED_INSTITUTION') && <p className="form-note">Ví hiện tại chưa có quyền cấp chứng chỉ (cần vai trò VERIFIED_INSTITUTION).</p>}
              </form>
            </Card>

            <Card eyebrow="QUẢN TRỊ" title="Xác minh tổ chức" description="Chỉ tài khoản quản trị viên mới thực hiện được thao tác này.">
              <form className="form-stack" onSubmit={event => runAction('verify', () => verifyInstitution(event))}>
                <Field label="Địa chỉ ví tổ chức" placeholder="0x…" value={verifyAddress} onChange={event => setVerifyAddress(event.target.value)} required />
                <button className="button button-secondary" disabled={!hasRole('ADMIN') || busy === 'verify'}>{busy === 'verify' ? 'Đang xử lý…' : 'Xác minh tổ chức'}</button>
                {identity && !hasRole('ADMIN') && <p className="form-note">Chức năng này chỉ dành cho quản trị viên.</p>}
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
        </section>

        <footer className="footer">
          <a className="brand footer-brand" href="#"><span className="brand-mark">S</span><span>Serty<span className="brand-accent">V</span></span></a>
          <span>Chứng chỉ số minh bạch, xác thực trên blockchain.</span>
          <button className="footer-link" onClick={() => runAction('health', refreshHealth)}>{health ? 'Backend đang hoạt động' : 'Kiểm tra kết nối backend'} <span aria-hidden="true">↗</span></button>
        </footer>
      </main>
    </div>
  )
}

export default App
