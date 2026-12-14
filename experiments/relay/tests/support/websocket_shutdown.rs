use super::relay::{Room, server::Authentication};
use breditor_collab_feasibility::rich_replica::SharedRichProfile;
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use std::{fs, net::SocketAddr, path::PathBuf, time::Duration};
use tokio::net::TcpStream;
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream, tungstenite};
use tungstenite::{
    Message, client::IntoClientRequest, http::HeaderValue, protocol::frame::coding::CloseCode,
};

const ORIGIN: &str = "http://127.0.0.1:1";
pub const DEADLINE: Duration = Duration::from_secs(15);
pub type TestResult<T = ()> = Result<T, Box<dyn std::error::Error>>;

pub struct Fixture {
    pub directory: PathBuf,
    pub profile: SharedRichProfile,
    pub authentication: String,
    pub token: String,
}

impl Fixture {
    pub fn new() -> TestResult<(Self, Room)> {
        let (nonce, _) = Authentication::issue_token()?;
        let (token, hash) = Authentication::issue_token()?;
        let directory = std::env::temp_dir().join(format!(
            "breditor-websocket-drain-{}-{}",
            std::process::id(),
            &nonce[..12]
        ));
        let schema = json!({"name":"example/websocket-drain","version":1});
        let configuration = json!({"format":"breditor/shared-rich-profile","formatVersion":1,
            "schema":schema,"extensions":[]})
        .to_string();
        let profile = SharedRichProfile::from_configuration_json(&configuration)?;
        fs::create_dir(&directory)?;
        let fixture = Self {
            directory,
            profile,
            authentication:
                json!({"format":"breditor/relay-auth","formatVersion":1,"origins":[ORIGIN],
                "accounts":[{"principal":"owner","tokenHash":hash}]})
                .to_string(),
            token,
        };
        let document = json!({"format":"breditor/document","formatVersion":2,"schema":schema,
        "schemaFingerprint":fixture.profile.schema().fingerprint().to_string(),
        "root":{"kind":"element","type":"breditor/document","entityId":null,
            "properties":{"breditor/document-id":"room"},"children":[
                {"kind":"element","type":"breditor/paragraph","entityId":null,
                "properties":{"breditor/block-id":"p"},"children":[]}
            ]}})
        .to_string();
        let room =
            Room::create(&fixture.directory.join("room.log"), &configuration, &document, "owner")?;
        Ok((fixture, room))
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.directory);
    }
}

pub struct Socket(WebSocketStream<MaybeTlsStream<TcpStream>>);

impl Socket {
    pub async fn connect(address: SocketAddr, path: &str) -> tungstenite::Result<Self> {
        let mut request = format!("ws://{address}{path}").into_client_request()?;
        request.headers_mut().insert("origin", HeaderValue::from_static(ORIGIN));
        tokio_tungstenite::connect_async(request).await.map(|(socket, _)| Self(socket))
    }

    pub async fn authenticate(&mut self, token: &str) -> TestResult<Value> {
        self.send("auth", json!({"kind":"authenticate","principal":"owner","token":token})).await?;
        let result = self.reply("auth").await?;
        assert_eq!(result["kind"], "authenticated");
        Ok(result)
    }

    pub async fn send(&mut self, id: &str, request: Value) -> TestResult {
        let envelope =
            json!({"format":"breditor/relay","formatVersion":1,"id":id,"request":request});
        tokio::time::timeout(DEADLINE, self.0.send(Message::Text(envelope.to_string().into())))
            .await??;
        Ok(())
    }

    async fn next(&mut self) -> TestResult<Message> {
        Ok(tokio::time::timeout(DEADLINE, self.0.next())
            .await?
            .ok_or("socket closed without a frame")??)
    }

    pub async fn reply(&mut self, id: &str) -> TestResult<Value> {
        loop {
            let Message::Text(text) = self.next().await? else {
                return Err("expected a reply frame".into());
            };
            let value: Value = serde_json::from_str(&text)?;
            if value["id"] == id {
                return Ok(value["result"].clone());
            }
            assert!(value["id"].is_null(), "unexpected reply while waiting for {id}: {value}");
        }
    }

    pub async fn going_away(&mut self, acknowledge: bool) -> TestResult {
        loop {
            match self.next().await? {
                Message::Close(Some(frame)) => {
                    assert_eq!(frame.code, CloseCode::Away);
                    if acknowledge {
                        tokio::time::timeout(DEADLINE, self.0.flush())
                            .await?
                            .map_err(|error| format!("flushing the close reply: {error}"))?;
                    }
                    return Ok(());
                }
                Message::Text(text) => {
                    let value: Value = serde_json::from_str(&text)?;
                    assert!(
                        value["id"].is_null(),
                        "unexpected request reply during shutdown: {value}"
                    );
                }
                _ => return Err("expected close code 1001".into()),
            }
        }
    }
}
