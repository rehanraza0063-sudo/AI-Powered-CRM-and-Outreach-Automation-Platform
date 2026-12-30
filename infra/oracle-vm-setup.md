# Oracle Cloud Always Free VM Deployment Guide

This guide deploys the CRM backend, n8n automation service, and Caddy reverse proxy on an Ubuntu Oracle Cloud VM using the repository's existing Docker Compose configuration.

The frontend is deployed separately (for example, using Cloudflare Pages), and PostgreSQL is hosted on Neon.

## 1. Prerequisites

You need:

- An Oracle Cloud account and available Always Free VM capacity.
- Ubuntu 22.04 LTS or 24.04 LTS.
- A public IPv4 address for the VM.
- A domain name or subdomain whose DNS A record points to the VM.
- A valid email address for Caddy certificate notifications.
- A Neon PostgreSQL database.
- Required API credentials for the integrations you intend to enable.

### Create the VM

In Oracle Cloud Console:

1. Open Compute → Instances → Create Instance.
2. Choose Ubuntu 22.04 or 24.04 LTS.
3. Select an Always Free eligible shape available in your region:
   - VM.Standard.E2.1.Micro, or
   - VM.Standard.A1.Flex, within the Always Free allocation.
4. Choose an appropriate boot volume (50 GB is a practical starting point).
5. Assign a public IPv4 address.
6. Save the SSH key securely if you intend to use SSH.

Always Free capacity and eligible shapes can vary by region. Confirm current eligibility in Oracle Cloud before creating the instance.

## 2. Configure DNS and Oracle Cloud Network Security

### DNS

Create a DNS A record for your API hostname.

Example:

- Type: A
- Name: api
- Value: YOUR_VM_PUBLIC_IP
- TTL: Provider default

The resulting hostname should be similar to:

`api.example.com`

Replace the example hostname with your actual domain.

If you configure an IPv6 AAAA record, ensure IPv6 routing and firewall rules are also correctly configured. Otherwise, do not publish an AAAA record.

### Oracle Cloud ingress rules

In the VM's Virtual Cloud Network (VCN), configure the applicable Security List or Network Security Group ingress rules.

Allow:

- TCP port 80 for HTTP and certificate validation.
- TCP port 443 for HTTPS.
- TCP port 22 only if SSH is required, restricted to the administrator's trusted public IP.

Do not create public ingress rules for:

- TCP 8000 (backend).
- TCP 5678 (n8n).
- TCP 5432 (PostgreSQL).

The application services should be reached through Caddy, not through their published application ports.

Important: Docker-published ports can bypass UFW filtering in common Docker configurations. Oracle Cloud network ingress rules must therefore block public access to ports 8000, 5678, and 5432.

For administration, Oracle Cloud Console access is an alternative to opening SSH publicly.

## 3. Configure the Ubuntu Firewall (UFW)

Connect to the VM through the Oracle Cloud Console or an approved SSH session.

Check UFW status:

```bash
sudo ufw status verbose
```

Set secure defaults:

```bash
sudo ufw default deny incoming
sudo ufw default allow outgoing
```

Allow HTTP and HTTPS:

```bash
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
```

If SSH administration is required, add a temporary rule restricted to the administrator's public IP **before enabling UFW**.

Replace `ADMIN_PUBLIC_IP` with the trusted administrator IP:

```bash
sudo ufw allow from ADMIN_PUBLIC_IP to any port 22 proto tcp
```

Do not add a broad public SSH rule unless absolutely necessary. If using Oracle Console instead, this SSH rule is not required.

Enable UFW only after adding any required SSH rule:

```bash
sudo ufw enable
sudo ufw status verbose
```

Review the output and confirm that only the intended inbound ports are allowed.

The intended application ingress is TCP 80 and 443. Remove the temporary SSH rule when it is no longer needed:

```bash
sudo ufw delete allow from ADMIN_PUBLIC_IP to any port 22 proto tcp
```

Do not remove an SSH rule while depending on that same SSH connection for access.

## 4. Install Docker and Docker Compose

Update Ubuntu packages:

```bash
sudo apt-get update
sudo apt-get upgrade -y
```

Install prerequisites:

```bash
sudo apt-get install -y ca-certificates curl
```

Create the Docker keyring directory:

```bash
sudo install -m 0755 -d /etc/apt/keyrings
```

Download Docker's official signing key:

```bash
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
```

Add the official Docker repository:

```bash
echo \
  "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu \
  $(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}") stable" | \
  sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
```

Install Docker Engine and Compose plugin:

```bash
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
```

Enable Docker:

```bash
sudo systemctl enable docker
sudo systemctl start docker
```

Verify installation:

```bash
sudo docker --version
sudo docker compose version
sudo docker run hello-world
```

Use `sudo docker` for deployment commands unless Docker group access has been configured securely.

## 5. Clone the Repository

Install Git:

```bash
sudo apt-get install -y git
```

Clone the project:

```bash
git clone https://github.com/atcodes172/AI-Powered-CRM-and-Outreach-Automation-Platform.git
```

Enter the repository:

```bash
cd AI-Powered-CRM-and-Outreach-Automation-Platform
```

Check the repository files:

```bash
ls -la
```

Confirm that the Docker Compose file and deployment configuration are present before proceeding.

## 6. Configure Production Environment Variables

Create the production environment file from the example:

```bash
cp .env.example .env
```

Edit it:

```bash
nano .env
```

Review every variable in `.env.example` and provide the correct production values required by the application.

In particular, configure:

- Production database connection string for Neon.
- A strong, unique application secret key.
- Required API credentials.
- Approved frontend CORS origins.
- Production webhook secrets, if required.
- Email configuration.
- Any other required integration settings.

Generate a strong random secret when a secret value is needed:

```bash
openssl rand -hex 32
```

For Neon PostgreSQL, use the connection string provided by Neon and ensure TLS is enabled (for example, `sslmode=require` where supported).

Configure CORS with only the actual approved frontend origin(s). Do not use unrestricted wildcard origins for production.

Keep email sandbox mode enabled until production email sending is explicitly approved.

If the application uses Gemini or another external integration, configure the real production credential only when that integration is intended to be active. Do not enable mock mode unintentionally.

The frontend's `VITE_` variables belong in the frontend build environment (for example, Cloudflare Pages), not in the backend runtime environment file unless the application explicitly requires otherwise.

Secure the environment file:

```bash
chmod 600 .env
```

Never commit `.env`, API keys, passwords, private keys, or other secrets to Git.

Before deployment, verify that `.env` is ignored by Git:

```bash
git status --short
```

Do not continue until required production settings have been reviewed.

## 7. Configure Caddy and the Public API Domain

Open the Caddy configuration:

```bash
nano infra/caddy/Caddyfile
```

The configuration should use your real public API hostname and a valid email address.

Example configuration:

```caddy
{
    email admin@example.com
}

api.example.com {
    encode gzip

    handle /api/* {
        reverse_proxy backend:8000
    }

    handle /health {
        rewrite * /api/v1/health
        reverse_proxy backend:8000
    }

    handle {
        respond "AI CRM Outreach API is running" 200
    }
}
```

Replace:

- `api.example.com` with the real public API hostname.
- `admin@example.com` with a valid email address.

The hostname must resolve to the VM's public IP before Caddy starts.

Caddy obtains and renews HTTPS certificates automatically when:

- DNS points to the VM.
- TCP ports 80 and 443 are reachable.
- The hostname is a valid public domain.
- The server can reach the certificate authority.

Do not use `.internal` hostnames for publicly trusted Let's Encrypt certificates.

The current deployment configuration exposes the backend API through Caddy. It does not provide a public n8n dashboard route.

The existing Compose configuration also sets n8n's `WEBHOOK_URL` to localhost and publishes port 5678. Do not expose n8n directly to the Internet. A correct public n8n hostname and webhook configuration require a separately approved Compose configuration change and validation.

If the backend needs to call n8n over the Docker network, its internal service URL may need to use `http://n8n:5678/webhook`. Confirm the application's expected webhook configuration before enabling automation.

Do not change the shared Docker Compose configuration as part of this guide without the required approval.

## 8. Start the Application

From the repository root:

```bash
sudo docker compose up -d --build
```

Check the services:

```bash
sudo docker compose ps
```

Review backend logs:

```bash
sudo docker compose logs --tail=100 backend
```

Review Caddy logs:

```bash
sudo docker compose logs --tail=100 caddy
```

Check the backend health endpoint locally on the VM:

```bash
curl -fsS http://localhost:8000/api/v1/health
```

If a service is unhealthy, inspect its logs before restarting or changing configuration.

## 9. Verify HTTPS and Public API Access

After DNS has propagated and Caddy has obtained a certificate, test:

```bash
curl -I https://api.example.com
```

Test the public health route:

```bash
curl -fsS https://api.example.com/health
```

Test the API health endpoint:

```bash
curl -fsS https://api.example.com/api/v1/health
```

Replace `api.example.com` with the actual hostname.

Check Caddy logs if certificate issuance or HTTPS access fails:

```bash
sudo docker compose logs --tail=200 caddy
```

Check the backend:

```bash
sudo docker compose logs --tail=200 backend
```

Confirm that:

- The API hostname resolves to the VM.
- HTTPS works without certificate warnings.
- The API health endpoint responds.
- Ports 8000, 5678, and 5432 are not publicly reachable.
- No real secrets are tracked by Git.

## 10. Troubleshooting

### Caddy cannot obtain a certificate

- Confirm the DNS A record points to the VM public IP.
- Confirm Oracle Cloud ingress allows TCP 80 and 443.
- Confirm UFW allows TCP 80 and 443.
- Confirm the Caddyfile contains a real public hostname and valid email.
- Review Caddy logs.

### Backend is unhealthy

- Check `sudo docker compose ps`.
- Review backend logs.
- Confirm `.env` exists and contains valid production values.
- Confirm the Neon database URL and connectivity.
- Check that the application health endpoint is `/api/v1/health`.

### Docker commands require sudo

Log out and back in after adding the login user to the Docker group, or continue using `sudo docker`.

### API is reachable locally but not publicly

- Verify the DNS record.
- Verify Oracle Cloud ingress rules for 80 and 443.
- Verify Caddy container health and logs.
- Do not open backend port 8000 as a workaround.

### SSH access stops working

- Use Oracle Cloud Console access to recover the VM.
- Review UFW rules.
- Confirm the Oracle Cloud ingress rule matches the administrator's trusted IP.
- Do not expose SSH to all public IP addresses as a permanent workaround.

## 11. Fallback Hosting Plan

If an Always Free VM is unavailable in the selected Oracle region:

1. Check another Oracle region or availability domain for eligible capacity.
2. Alternatively, use another Ubuntu VPS with a public IPv4 address and Docker Compose support.
3. Reuse this guide's Docker, environment, firewall, and Caddy deployment steps.
4. Keep PostgreSQL on Neon and the frontend on Cloudflare Pages if those services remain available.
5. Keep ports 8000, 5678, and 5432 private; expose only the reverse proxy on ports 80 and 443.

Confirm the alternative host's pricing, resource limits, architecture compatibility, backups, and network rules before migration.

## 12. Operational Security Checklist

- [ ] `.env` contains production values and is not committed.
- [ ] `SECRET_KEY` and webhook secrets are unique and strong.
- [ ] Neon database connection uses TLS.
- [ ] CORS allows only approved frontend origins.
- [ ] DNS points to the correct public IP.
- [ ] Caddy uses the real domain and email.
- [ ] HTTPS certificate is valid.
- [ ] UFW inbound application rules allow only 80 and 443.
- [ ] SSH is restricted or managed through Oracle Console.
- [ ] Oracle Cloud rules block public access to ports 8000, 5678, and 5432.
- [ ] Email sandbox mode remains enabled until production sending is approved.
- [ ] Docker logs and service health have been checked.
- [ ] VM and database backup/recovery procedures are documented separately.
