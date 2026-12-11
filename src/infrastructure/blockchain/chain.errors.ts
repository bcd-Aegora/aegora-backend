export class ChainDisabledError extends Error {
  constructor(message = 'Blockchain chain adapter is disabled') {
    super(message);
    this.name = 'ChainDisabledError';
  }
}

export class ChainConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ChainConfigError';
  }
}

export class ChainRevertError extends Error {
  constructor(
    public readonly reason: string,
    public readonly contractName: string,
    public readonly functionName: string,
  ) {
    super(`${contractName}.${functionName}: ${reason}`);
    this.name = 'ChainRevertError';
  }
}

export class ChainUncertainError extends Error {
  constructor(
    message: string,
    public readonly txHash?: string,
  ) {
    super(txHash ? `${message} (txHash=${txHash})` : message);
    this.name = 'ChainUncertainError';
  }
}
