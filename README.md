# LumenHealth

**An electronic medical records and hospital management platform for modern healthcare facilities.**

[Visit Website](<https://thelumenhealth.vercel.app>)

---

## About

LumenHealth brings essential hospital workflows into one platform, helping healthcare teams manage patient information and coordinate care across a facility.

## Features

- Patient registration and patient records
- Appointment scheduling, walk-ins, and queue management
- Outpatient encounters and clinical documentation
- Diagnoses, prescriptions, and discharge workflows
- Organisation and branch-aware access controls
- Role-based permissions and audit trails

## Technology Stack

- **Frontend:** React + Vite
- **Backend:** NestJS
- **Database:** PostgreSQL
- **ORM:** Prisma
- **Language:** TypeScript
- **Package Manager:** pnpm Workspaces

## Getting Started

### Prerequisites

Ensure you have the following installed:

- [Node.js](<https://nodejs.org/>) (use the version specified by the repository).
- [pnpm](<https://pnpm.io/>) (use the version specified by the repository).
- [Git](<https://git-scm.com/>).
- [Docker](<https://www.docker.com/>) and Docker Compose (if required by the local development environment).

### Installation

**1\. Clone the repository**

bash

```bash
git clone <repository-url>
cd LumenHealth
```

**2\. Enable Corepack**

bash

```bash
corepack enable
```

**3\. Install dependencies**

bash

```bash
pnpm install
```

**4\. Bootstrap the development environment**

bash

```bash
pnpm bootstrap
```

**5\. Start the development applications**

bash

```bash
pnpm dev
```

### Environment Configuration

Copy the repository's example environment file(s) and configure the required database and application settings.

Refer to the development setup documentation for the exact environment variables and local services required.

> **Important:** Never commit `.env` files, credentials, API keys, or other sensitive information to the repository.

## Available Commands

| Command | Description |
| --- | --- |
| `pnpm bootstrap` | Prepare the local development environment. |
| `pnpm dev` | Start the development applications. |
| `pnpm check` | Run the project's quality checks. |
| `pnpm test:e2e` | Run browser end-to-end tests. |

For the complete and up-to-date list of commands, check the root and application-level `package.json` files.

## Documentation

For additional information about the project, architecture, and development workflow, refer to:

- `docs/development/setup.md` – Development environment setup.
- `docs/` – Project documentation, architecture details, and additional development guidance.

## Contributing

Contributions are welcome\! To contribute to LumenHealth:

1. Review the project documentation and existing coding conventions.
2. Create a new branch for your changes.
3. Keep changes focused and include tests where appropriate.
4. Run the relevant linting, type-checking, testing, and build commands.
5. Update the documentation whenever behaviour or setup instructions change.

Please open an issue to discuss significant changes before investing substantial effort.

## Security

Do not report security vulnerabilities through public issues.

Instead, contact the project maintainers privately with a description of the vulnerability and steps to reproduce it.

## License

See the repository's `LICENSE` file for the applicable license.

If no `LICENSE` file is present, all rights remain with the copyright holder, and reuse is not automatically permitted. :::

## Stellar anchoring service

Audit anchoring and export signing: [apps/stellar-service](apps/stellar-service/README.md), [runbook](docs/stellar-service-runbook.md).
