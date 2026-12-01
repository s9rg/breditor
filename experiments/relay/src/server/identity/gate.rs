//! The document server's single admission point for identities: adapter, principal claim,
//! reserved service principal, expiry and revocation, plus the live-socket recheck signal.
use super::{
    AuthenticatedPrincipal, Credentials, IdentityAdapter, IdentityClock, IdentityError,
    MAX_CREDENTIAL_BYTES, RevocationCheck,
};
use std::{sync::Arc, time::Duration};
use tokio::sync::watch;

/// A refused identity. `revoked` names the verified subject when (and only when) the credentials
/// were valid but revoked, so the server can audit the denial against a real actor.
pub(in crate::server) struct Refusal {
    pub error: IdentityError,
    pub revoked: Option<String>,
}
impl From<IdentityError> for Refusal {
    fn from(error: IdentityError) -> Self {
        Self { error, revoked: None }
    }
}

pub(in crate::server) struct IdentityGate {
    adapter: Arc<dyn IdentityAdapter>,
    revocation: Option<Arc<dyn RevocationCheck>>,
    clock: IdentityClock,
    reserved: Option<String>,
    /// The original static-account mode: inline (non-blocking) checks and the original
    /// `403 permission_denied` rendering.
    legacy: bool,
    recheck: Duration,
    changed: watch::Sender<u64>,
}

impl IdentityGate {
    pub(in crate::server) fn new(
        adapter: Arc<dyn IdentityAdapter>,
        revocation: Option<Arc<dyn RevocationCheck>>,
        clock: IdentityClock,
        reserved: Option<String>,
        legacy: bool,
        recheck: Duration,
    ) -> Self {
        let (changed, _) = watch::channel(0);
        Self { adapter, revocation, clock, reserved, legacy, recheck, changed }
    }
    pub(in crate::server) fn legacy(&self) -> bool {
        self.legacy
    }
    pub(in crate::server) fn recheck_interval(&self) -> Duration {
        self.recheck
    }
    pub(in crate::server) fn subscribe(&self) -> watch::Receiver<u64> {
        self.changed.subscribe()
    }
    pub(in crate::server) fn notify(&self) {
        self.changed.send_modify(|n| *n = n.wrapping_add(1));
    }
    fn admit_now(&self, credentials: &Credentials<'_>) -> Result<AuthenticatedPrincipal, Refusal> {
        if credentials.bearer.is_some_and(|b| b.len() > MAX_CREDENTIAL_BYTES)
            || credentials.claimed_principal.is_some_and(|p| p.len() > MAX_CREDENTIAL_BYTES)
        {
            return Err(IdentityError::Malformed.into());
        }
        let principal = self.adapter.identify(credentials)?;
        if credentials.claimed_principal.is_some_and(|c| !c.is_empty() && c != principal.subject())
            || self.reserved.as_deref() == Some(principal.subject())
        {
            return Err(IdentityError::Rejected.into());
        }
        self.recheck_now(&principal).map_err(|error| Refusal {
            error,
            revoked: (error == IdentityError::Revoked).then(|| principal.subject().to_owned()),
        })?;
        Ok(principal)
    }
    fn recheck_now(&self, principal: &AuthenticatedPrincipal) -> Result<(), IdentityError> {
        if principal.expires_at_ms().is_some_and(|at| (self.clock)() >= at) {
            return Err(IdentityError::Expired);
        }
        match &self.revocation {
            // Only the two documented classes leave a revocation check; anything else fails closed
            // as unavailable rather than being mistaken for a caller error.
            Some(check) => check.check(principal).map_err(|error| match error {
                IdentityError::Revoked => IdentityError::Revoked,
                _ => IdentityError::Unavailable,
            }),
            None => Ok(()),
        }
    }
    /// Authenticate one request or socket handshake.
    pub(in crate::server) async fn admit(
        self: &Arc<Self>,
        bearer: Option<String>,
        claimed: Option<String>,
    ) -> Result<AuthenticatedPrincipal, Refusal> {
        let run = move |gate: &Self| {
            gate.admit_now(&Credentials {
                bearer: bearer.as_deref(),
                claimed_principal: claimed.as_deref(),
            })
        };
        if self.legacy {
            return run(self);
        }
        let gate = self.clone();
        tokio::task::spawn_blocking(move || run(&gate))
            .await
            .unwrap_or_else(|_| Err(IdentityError::Unavailable.into()))
    }
    /// Re-validate an admitted principal (expiry and revocation) for a live session.
    pub(in crate::server) async fn recheck(
        self: &Arc<Self>,
        principal: &AuthenticatedPrincipal,
    ) -> Result<(), IdentityError> {
        if self.legacy {
            return self.recheck_now(principal);
        }
        let (gate, principal) = (self.clone(), principal.clone());
        tokio::task::spawn_blocking(move || gate.recheck_now(&principal))
            .await
            .unwrap_or(Err(IdentityError::Unavailable))
    }
}
