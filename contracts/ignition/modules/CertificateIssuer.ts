import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

export default buildModule("CertificateIssuerModule", (m) => {
  const certificateIssuer = m.contract("CertificateIssuer");
  return { certificateIssuer };
});
