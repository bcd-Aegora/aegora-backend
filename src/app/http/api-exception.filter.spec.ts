import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { AppError } from '../errors/app-error';
import { ErrorCodes } from '../errors/error-codes';
import { ApiExceptionFilter } from './api-exception.filter';

describe('ApiExceptionFilter', () => {
  it('returns the stable AppError envelope with correlation id', () => {
    const filter = new ApiExceptionFilter();
    let body: unknown;
    let statusCode: number | undefined;

    filter.catch(
      new AppError(ErrorCodes.AGENT_NOT_FOUND, 'Agent not found', 404),
      {
        getType: () => 'http',
        switchToHttp: () => ({
          getRequest: () => ({ requestId: 'cor_test' }),
          getResponse: () => ({
            status: (code: number) => {
              statusCode = code;
              return {
                json: (payload: unknown) => {
                  body = payload;
                },
              };
            },
          }),
        }),
      } as never,
    );

    expect(statusCode).toBe(404);
    expect(body).toEqual({
      error: {
        code: ErrorCodes.AGENT_NOT_FOUND,
        message: 'Agent not found',
        correlationId: 'cor_test',
      },
    });
  });

  it('maps Nest HTTP exceptions without leaking stacks', () => {
    const filter = new ApiExceptionFilter();
    let body: unknown;

    filter.catch(new UnauthorizedException('Missing bearer token'), {
      getType: () => 'http',
      switchToHttp: () => ({
        getRequest: () => ({ requestId: 'cor_auth' }),
        getResponse: () => ({
          status: () => ({
            json: (payload: unknown) => {
              body = payload;
            },
          }),
        }),
      }),
    } as never);

    expect(body).toEqual({
      error: {
        code: ErrorCodes.UNAUTHORIZED,
        message: 'Missing bearer token',
        correlationId: 'cor_auth',
      },
    });
  });

  it('maps validation failures to VALIDATION_ERROR', () => {
    const filter = new ApiExceptionFilter();
    let body: unknown;

    filter.catch(new BadRequestException(['name must be a string']), {
      getType: () => 'http',
      switchToHttp: () => ({
        getRequest: () => ({ requestId: 'cor_val' }),
        getResponse: () => ({
          status: () => ({
            json: (payload: unknown) => {
              body = payload;
            },
          }),
        }),
      }),
    } as never);

    expect(body).toEqual({
      error: {
        code: ErrorCodes.VALIDATION_ERROR,
        message: 'name must be a string',
        correlationId: 'cor_val',
      },
    });
  });
});
