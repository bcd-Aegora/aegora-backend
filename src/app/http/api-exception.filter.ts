import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AppError } from '../errors/app-error';
import { ErrorCodes } from '../errors/error-codes';

type ErrorBody = {
  error: {
    code: string;
    message: string;
    correlationId: string;
  };
};

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() !== 'http') {
      throw exception;
    }

    const ctx = host.switchToHttp();
    const response = ctx.getResponse<{
      status: (code: number) => { json: (body: ErrorBody) => void };
      setHeader?: (name: string, value: string) => void;
      getHeader?: (name: string) => number | string | string[] | undefined;
    }>();
    const request = ctx.getRequest<{
      requestId?: string;
      headers?: Record<string, string | string[] | undefined>;
    }>();

    const correlationId = resolveCorrelationId(request, response);
    response.setHeader?.('x-request-id', correlationId);
    const { status, code, message } = mapException(exception);

    response.status(status).json({
      error: {
        code,
        message,
        correlationId,
      },
    });
  }
}

function resolveCorrelationId(
  request: {
    requestId?: string;
    headers?: Record<string, string | string[] | undefined>;
  },
  response: {
    getHeader?: (name: string) => number | string | string[] | undefined;
  },
): string {
  if (typeof request.requestId === 'string' && request.requestId.length > 0) {
    return request.requestId;
  }

  const header = request.headers?.['x-request-id'];
  if (typeof header === 'string' && header.length > 0) {
    return header;
  }

  const responseHeader = response.getHeader?.('x-request-id');
  if (typeof responseHeader === 'string' && responseHeader.length > 0) {
    return responseHeader;
  }

  return randomUUID();
}

function mapException(exception: unknown): {
  status: number;
  code: string;
  message: string;
} {
  if (exception instanceof AppError) {
    return {
      status: exception.httpStatus,
      code: exception.code,
      message: exception.message,
    };
  }

  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    const response = exception.getResponse();
    const message = extractHttpMessage(response, exception.message);

    if (status === HttpStatus.UNAUTHORIZED) {
      return {
        status,
        code: ErrorCodes.UNAUTHORIZED,
        message,
      };
    }

    if (status === HttpStatus.FORBIDDEN) {
      return {
        status,
        code: ErrorCodes.FORBIDDEN,
        message,
      };
    }

    if (status === HttpStatus.NOT_FOUND) {
      return {
        status,
        code: ErrorCodes.NOT_FOUND,
        message,
      };
    }

    if (status === HttpStatus.BAD_REQUEST) {
      return {
        status,
        code: ErrorCodes.VALIDATION_ERROR,
        message,
      };
    }

    return {
      status,
      code: ErrorCodes.INTERNAL_ERROR,
      message,
    };
  }

  return {
    status: HttpStatus.INTERNAL_SERVER_ERROR,
    code: ErrorCodes.INTERNAL_ERROR,
    message: 'An unexpected error occurred',
  };
}

function extractHttpMessage(
  response: string | object,
  fallback: string,
): string {
  if (typeof response === 'string') {
    return response;
  }

  if (response && typeof response === 'object') {
    const body = response as { message?: string | string[] };
    if (Array.isArray(body.message)) {
      return body.message.join('; ');
    }
    if (typeof body.message === 'string') {
      return body.message;
    }
  }

  return fallback;
}
